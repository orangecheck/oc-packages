import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    BALANCE_STATEMENT_TEXT,
    statementMatchesLedger,
    verifyBalanceStatement,
    type BalanceStatement,
    type LedgerExportLike,
} from '../balance';

/**
 * me.ochk.io made these vectors with its own encoder and signer
 * (src/lib/me/balance-statement.ts), so this verifier is held to the bytes
 * the server signs, not to bytes this file wrote.
 */
type VectorFile = {
    keys: { kty: 'OKP'; crv: 'Ed25519'; x: string; kid: string }[];
    good: { name: string; statement: unknown; ledger?: LedgerExportLike }[];
    bad: { name: string; reason: string; statement: unknown }[];
};
const vectors = (file: string) =>
    JSON.parse(readFileSync(join(__dirname, '..', '..', 'test-vectors', file), 'utf8')) as VectorFile;
const VECTORS = vectors('balance-statement.json');
const V2 = vectors('balance-statement-v2.json');

const decoded = (w: unknown) =>
    JSON.parse(
        Buffer.from((w as { canonical_b64: string }).canonical_b64, 'base64').toString('utf8')
    ) as Record<string, unknown>;

describe('verifyBalanceStatement', () => {
    it('has four good vectors and at least one bad one per refusal', () => {
        expect(VECTORS.good).toHaveLength(4);
        expect([...new Set(VECTORS.bad.map((b) => b.reason))].sort()).toEqual(
            ['bad_signature', 'id_mismatch', 'malformed', 'not_canonical', 'unknown_kid'].sort()
        );
    });

    it("refuses v1's fields under version 2, and block height 0, though signed", async () => {
        const v2 = VECTORS.bad.find((b) => decoded(b.statement).v === 2)!;
        const h0 = VECTORS.bad.find((b) => decoded(b.statement).as_of_height === 0)!;
        for (const b of [v2, h0]) {
            expect(await verifyBalanceStatement(b.statement, VECTORS.keys)).toMatchObject({
                ok: false,
                reason: 'malformed',
            });
        }
    });

    it.each(VECTORS.good.map((g) => [g.name, g] as const))('accepts %s', async (_n, g) => {
        const result = await verifyBalanceStatement(g.statement, { keys: VECTORS.keys });
        expect(result).toMatchObject({ ok: true });
        if (!result.ok) return;
        expect(result.statement).toEqual({
            id: (g.statement as { id: string }).id,
            ...decoded(g.statement),
        });
        expect(result.statement.statement).toBe(BALANCE_STATEMENT_TEXT);
    });

    it.each(VECTORS.bad.map((b) => [b.name, b] as const))('refuses %s', async (_n, b) => {
        const result = await verifyBalanceStatement(b.statement, VECTORS.keys);
        expect(result).toMatchObject({ ok: false, reason: b.reason });
    });

    it('takes a list of keys or a JWKS document, and needs the signing key among them', async () => {
        const good = VECTORS.good[0]!.statement;
        expect((await verifyBalanceStatement(good, VECTORS.keys)).ok).toBe(true);
        expect(await verifyBalanceStatement(good, [])).toMatchObject({ reason: 'unknown_kid' });
        const other = { ...VECTORS.keys[0]!, x: 'A'.repeat(43) };
        expect(await verifyBalanceStatement(good, [other])).toMatchObject({
            ok: false,
            reason: 'bad_signature',
        });
    });

    it('refuses what is not a wrapped statement, and never throws', async () => {
        const good = VECTORS.good[0]!.statement as Record<string, unknown>;
        for (const w of [
            null,
            'x',
            [],
            { ...good, id_scheme: 'routing' },
            { ...good, canonical_b64: '%%%' },
            { ...good, canonical_hex: '00' },
            { ...good, signature: { ...(good.signature as object), alg: 'ES256' } },
        ]) {
            expect(await verifyBalanceStatement(w, VECTORS.keys)).toMatchObject({
                ok: false,
                reason: 'malformed',
            });
        }
    });
});

/** A statement with every field right, re-encoded from `fields` and signed by a key made here. */
async function signed(fields: Record<string, unknown>, text?: string) {
    const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
        'sign',
        'verify',
    ])) as CryptoKeyPair;
    const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k-test' };
    const bytes = new TextEncoder().encode(text ?? JSON.stringify(fields));
    const digest = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
    const sig = Buffer.from(await crypto.subtle.sign('Ed25519', pair.privateKey, bytes)).toString('hex');
    return {
        keys: [jwk as never],
        statement: {
            id: digest,
            id_scheme: 'sha256',
            digest_sha256: digest,
            canonical_b64: Buffer.from(bytes).toString('base64'),
            signature: { alg: 'EdDSA', kid: 'k-test', sig_hex: sig },
        },
    };
}

describe('the signed fields', () => {
    const base = decoded(VECTORS.good[0]!.statement);

    it('accepts the vector re-signed by another key, so the cases below fail on one rule each', async () => {
        const { keys, statement } = await signed(base);
        expect((await verifyBalanceStatement(statement, keys)).ok).toBe(true);
    });

    it.each([
        ['another statement text', { ...base, statement: 'The balance orangecheck owes this account.' }],
        ['held by someone else', { ...base, held_by: 'someone' }],
        ['another kind', { ...base, kind: 'oc-me-activity' }],
        ['did_ocs out of order', { ...base, did_ocs: ['did:oc:zz', base.did_oc] }],
        ['did_oc not among did_ocs', { ...base, did_ocs: ['did:oc:other'] }],
        ['as_of with milliseconds', { ...base, as_of: '2026-12-08T10:21:33.000Z' }],
        ['a negative figure', { ...base, maturing_sats: -1 }],
        ['a fractional figure', { ...base, balance_sats: 1200.5 }],
        ['vested above balance', { ...base, vested_sats: (base.balance_sats as number) + 1 }],
        ['no block hash', { ...base, as_of_block: 'tip' }],
        ['a short ledger hash', { ...base, ledger_sha256: 'ab' }],
        ['an extra field', { ...base, note: 'x' }],
        ['fields out of order', { kind: base.kind, ...base }],
    ])('refuses %s as malformed', async (_n, fields) => {
        const { keys, statement } = await signed(fields as Record<string, unknown>);
        expect(await verifyBalanceStatement(statement, keys)).toMatchObject({
            ok: false,
            reason: 'malformed',
        });
    });

    it('refuses a digest_sha256 that is not the digest, even with the right id', async () => {
        const { keys, statement } = await signed(base);
        const wrong = { ...statement, digest_sha256: '00'.repeat(32) };
        expect(await verifyBalanceStatement(wrong, keys)).toMatchObject({ reason: 'id_mismatch' });
    });
});

const WITH_LEDGER = VECTORS.good.filter((g) => g.ledger);

async function verifiedOf(g: (typeof VECTORS.good)[number]): Promise<BalanceStatement> {
    const r = await verifyBalanceStatement(g.statement, VECTORS.keys);
    if (!r.ok) throw new Error(r.reason);
    return r.statement;
}

describe('statementMatchesLedger', () => {
    it('has a vector whose ledger holds sats not yet vested, judged at a block', async () => {
        expect(WITH_LEDGER).toHaveLength(3);
        const held = WITH_LEDGER[2]!;
        const st = await verifiedOf(held);
        expect(st.maturing_sats).toBeGreaterThan(0);
        expect(st.vested_sats).toBeLessThan(st.balance_sats);
        expect(held.ledger!.body.vesting?.chain_tip?.height).toBe(st.as_of_height);
    });

    it("has a merged vector whose export lists the account's own did first, not sorted", async () => {
        const merged = WITH_LEDGER[1]!;
        const st = await verifiedOf(merged);
        const listed = merged.ledger!.body.identity.did_ocs!;
        expect(st.did_ocs.length).toBeGreaterThan(1);
        expect(listed[0]).toBe(st.did_oc);
        expect(listed).not.toEqual([...listed].sort());
        expect([...listed].sort()).toEqual(st.did_ocs);
    });

    describe.each(WITH_LEDGER.map((g) => [g.name, g] as const))('%s', (_n, g) => {
        const ledger = g.ledger!;

        it('agrees with the export made in the same call', async () => {
            expect(await statementMatchesLedger(await verifiedOf(g), ledger)).toEqual({ ok: true });
        });

        it.each([
            ['balance_sats', 'balance_sats'],
            ['vested_sats', 'vested_balance_sats'],
            ['maturing_sats', 'maturing_sats'],
            ['pending_distributions_sats', 'pending_distributions_sats'],
            ['distributable_sats', 'distributable_sats'],
        ] as const)('compares %s with the ledger', async (mine, theirs) => {
            const st = { ...(await verifiedOf(g)), [mine]: ledger.body.ledger[theirs] + 7 };
            expect(await statementMatchesLedger(st, ledger)).toEqual({
                ok: false,
                mismatches: [mine],
            });
        });

        it('compares every account merged in, and the time to the second', async () => {
            const st = await verifiedOf(g);
            const others = { ...st, did_ocs: [...st.did_ocs, 'did:oc:zzz-not-in-it'] };
            expect(await statementMatchesLedger(others, ledger)).toEqual({
                ok: false,
                mismatches: ['did_ocs'],
            });
            const later = { ...st, as_of: '2030-01-01T00:00:00Z' };
            expect(await statementMatchesLedger(later, ledger)).toEqual({
                ok: false,
                mismatches: ['as_of'],
            });
        });
    });

    it('holds the statement to the block the ledger judged at, and only then', async () => {
        const plain = WITH_LEDGER[0]!;
        const held = WITH_LEDGER[2]!;
        expect(plain.ledger!.body.vesting?.chain_tip ?? null).toBeNull();
        const p = await verifiedOf(plain);
        const elsewhere = { as_of_height: p.as_of_height + 1, as_of_block: 'ff'.repeat(32) };
        expect(await statementMatchesLedger({ ...p, ...elsewhere }, plain.ledger!)).toEqual({ ok: true });
        const h = await verifiedOf(held);
        expect(await statementMatchesLedger({ ...h, ...elsewhere }, held.ledger!)).toEqual({
            ok: false,
            mismatches: ['as_of_height', 'as_of_block'],
        });
    });

    it('names each figure, the account and the hash that disagree', async () => {
        const g = WITH_LEDGER[0]!;
        const st = await verifiedOf(g);
        const changed = structuredClone(g.ledger!);
        changed.body.ledger.distributable_sats += 1;
        changed.body.identity.did_oc = 'did:oc:someone-else';
        expect(await statementMatchesLedger(st, changed)).toEqual({
            ok: false,
            mismatches: ['ledger_sha256', 'did_oc', 'distributable_sats'],
        });
        expect(await statementMatchesLedger(st, { body: null } as never)).toEqual({
            ok: false,
            mismatches: ['body'],
        });
    });
});

describe('v2: the statement names the account\'s identity key', () => {
    const states = V2.good.map((g) => {
        const k = decoded(g.statement).identity_key as Record<string, unknown> | null;
        return k === null ? 'none' : `${k.key_holder}${k.address === null ? ' unread' : ''}`;
    });

    it('has one good vector per key state, and a bad one per refusal', () => {
        expect(states).toEqual(['orangecheck', 'orangecheck unread', 'user', 'none']);
        expect([...new Set(V2.bad.map((b) => b.reason))].sort()).toEqual(
            ['bad_signature', 'id_mismatch', 'malformed', 'not_canonical', 'unknown_kid'].sort()
        );
    });

    it.each(V2.good.map((g) => [g.name, g] as const))('accepts %s', async (_n, g) => {
        const result = await verifyBalanceStatement(g.statement, V2.keys);
        expect(result).toMatchObject({ ok: true });
        if (!result.ok) return;
        expect(result.statement).toEqual({ id: (g.statement as { id: string }).id, ...decoded(g.statement) });
        expect(result.statement.v).toBe(2);
        if (result.statement.v === 2) expect(result.statement.identity_key).toEqual(decoded(g.statement).identity_key);
    });

    it.each(V2.bad.map((b) => [b.name, b] as const))('refuses %s', async (_n, b) => {
        const result = await verifyBalanceStatement(b.statement, V2.keys);
        expect(result).toMatchObject({ ok: false, reason: b.reason });
    });

    it.each(V2.good.filter((g) => g.ledger).map((g) => [g.name, g] as const))(
        'agrees with the ledger made with %s',
        async (_n, g) => {
            const r = await verifyBalanceStatement(g.statement, V2.keys);
            if (!r.ok) throw new Error(r.reason);
            expect(await statementMatchesLedger(r.statement, g.ledger!)).toEqual({ ok: true });
        }
    );

    it('still reads every v1 vector as v1', async () => {
        for (const g of VECTORS.good) {
            const r = await verifyBalanceStatement(g.statement, VECTORS.keys);
            expect(r.ok && r.statement.v).toBe(1);
            expect(r.ok && 'identity_key' in r.statement).toBe(false);
        }
    });
});

describe('the signed fields of v2', () => {
    const held = decoded(V2.good[0]!.statement);
    const taken = decoded(V2.good[2]!.statement);
    const hk = held.identity_key as Record<string, unknown>;
    const tk = taken.identity_key as Record<string, unknown>;
    const withKey = (base: Record<string, unknown>, key: unknown) => ({ ...base, identity_key: key });
    const { identity_key: _dropped, ...noKey } = held;

    it.each([
        ['a held key', held],
        ['a held key not read back yet', withKey(held, { ...hk, address: null })],
        ['a taken-over key', taken],
        ['no key', withKey(held, null)],
        ['a testnet address', withKey(held, { ...hk, address: 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx' })],
    ])('accepts %s re-signed by another key', async (_n, fields) => {
        const { keys, statement } = await signed(fields as Record<string, unknown>);
        expect((await verifyBalanceStatement(statement, keys)).ok).toBe(true);
    });

    it.each([
        ['no identity_key', { ...noKey, v: 2 }],
        ['identity_key last', { ...noKey, v: 2, identity_key: hk }],
        ['identity_key under version 1', { ...held, v: 1 }],
        ['version 3', { ...held, v: 3 }],
        // v1's fields, so the version is all that refuses it.
        ['version 3 with v1 fields', { ...noKey, v: 3 }],
        ['identity_key a string', withKey(held, 'bc1q')],
        ['identity_key a list', withKey(held, [])],
        ['key fields out of order', withKey(held, { key_holder: hk.key_holder, ...hk })],
        ['a key field more', withKey(held, { ...hk, since: '2026-12-01T00:00:00.000Z' })],
        ['a key field fewer', withKey(held, { address: hk.address, key_holder: hk.key_holder, binding_id: hk.binding_id })],
        // On the taken-over key, so the takeover rule cannot be what refuses it.
        ['another holder', withKey(taken, { ...tk, key_holder: 'federation' })],
        ['a binding id in capitals', withKey(held, { ...hk, binding_id: String(hk.binding_id).toUpperCase() })],
        ['a short binding id', withKey(held, { ...hk, binding_id: 'ab' })],
        ['a held key with a takeover id', withKey(held, { ...hk, takeover_id: tk.takeover_id })],
        ['a taken-over key with no takeover id', withKey(taken, { ...tk, takeover_id: null })],
        ['a taken-over key with a short takeover id', withKey(taken, { ...tk, takeover_id: 'ab' })],
        ['a taken-over key with no address', withKey(taken, { ...tk, address: null })],
        ['an address in capitals', withKey(held, { ...hk, address: String(hk.address).toUpperCase() })],
        ['an address that is a number', withKey(held, { ...hk, address: 1 })],
        ['a legacy address', withKey(held, { ...hk, address: '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2' })],
        // Lowercase bech32 of another chain, so only the prefix refuses it.
        ['another chain\'s address', withKey(held, { ...hk, address: 'ltc1qw508d6qejxtdg4y5r3zarvary0c5xw7kgmn4n9' })],
    ])('refuses %s as malformed', async (_n, fields) => {
        const { keys, statement } = await signed(fields as Record<string, unknown>);
        expect(await verifyBalanceStatement(statement, keys)).toMatchObject({
            ok: false,
            reason: 'malformed',
        });
    });
});
