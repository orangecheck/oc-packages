// Cross-implementation conformance harness.
//
// Loads every committed test vector in oc-pledge-protocol/test-vectors/ and
// asserts the SDK reproduces them byte-for-byte. The vectors are the spec's
// ground truth; an implementation that fails here is non-conformant by
// definition.
//
// Vector shapes (per oc-pledge-protocol/test-vectors/README.md):
//   A — envelope vectors (pledge / outcome / abandonment) — assert canonical
//       message + id + envelope round-trip
//   B — verification or transition vectors — bond / state / bilateral
//   C — malformed-input vectors — must raise the named error code
//
// A vector with a signature_check (v59-v63) is also verified with the real
// BIP-322 verifier and must get the verdict it names.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifySignature } from '@orangecheck/bip322';
import { describe, expect, it } from 'vitest';

import {
    canonicalAbandonmentMessage,
    canonicalOutcomeMessage,
    canonicalPledgeMessage,
    computeAbandonmentId,
    computeOutcomeId,
    computePledgeId,
    pledgeCanonicalInputFromEnvelope,
} from './canonical.js';
import { createPledge, PledgeError, verifyPledge } from './pledge.js';
import { verifyOutcome } from './outcome.js';
import { verifyAbandonment } from './abandonment.js';
import { classifyState } from './state.js';
import { verifyBond } from './bond.js';
import { checkPledgeCreateScope } from './delegation.js';
import {
    ENVELOPE_VERSION,
    type AbandonmentCanonicalInput,
    type AttestationLookup,
    type AbandonmentEnvelope,
    type OutcomeCanonicalInput,
    type OutcomeEnvelope,
    type PledgeBond,
    type PledgeCanonicalInput,
    type PledgeEnvelope,
    type JudgedPledgeState,
    type KeyHolderCheck,
    type KeyHolderVerdict,
    type ResolutionMechanism,
    type VerifyBip322,
} from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

function locateVectorsDir(): string | null {
    if (process.env.OC_PLEDGE_VECTORS_DIR && existsSync(process.env.OC_PLEDGE_VECTORS_DIR)) {
        return process.env.OC_PLEDGE_VECTORS_DIR;
    }
    const sibling = resolve(__dirname, '..', '..', '..', 'oc-pledge-protocol', 'test-vectors');
    if (existsSync(sibling)) return sibling;
    return null;
}

interface AnyVector {
    description: string;
    kind: string;
    inputs: Record<string, unknown>;
    expected: Record<string, unknown>;
    // v59-v63: a real signature from a disclosed burn key, and its expected verdict.
    signature_check?: {
        address_type: 'p2pkh' | 'p2sh_p2wpkh' | 'p2wpkh' | 'p2tr';
        format: 'bip137' | 'bip322-simple';
        signed_message: string;
        expected: { outcome: 'ACCEPT' } | { outcome: 'REJECT'; error_code: 'E_PLEDGE_BAD_SIG' };
    };
    // v78-v83: the verdict OC Attest KEY-HOLDER.md §8 gives each signature, and the state that follows.
    key_holder_check?: {
        pledge: KeyHolderBlock;
        outcomes?: KeyHolderBlock[];
        abandonment?: KeyHolderBlock;
        expected: { state: JudgedPledgeState } | { error: string };
    };
    // v65-v66: the verdict OC Attest KEY-HOLDER.md §8.1 gives the wallet's link, and
    // the result for a verifier that reads wallet links (SPEC §8 linkedNow).
    wallet_link_check?: {
        wallet_link: { wallet: string; swearer: string; verdict: { accept: boolean; reason: string } };
        expected: { ok: boolean; code: string | null };
    };
}

interface KeyHolderBlock {
    signer: string;
    keys_vector: string;
    keys_case?: number;
    evidence: Record<string, never>;
    verdict: KeyHolderVerdict;
}

/** The real BIP-322 verifier, never a stub that answers true. */
const realBip322: VerifyBip322 = (msg, signature, address) =>
    verifySignature(address, msg, signature);

const dir = locateVectorsDir();
const vectors: { name: string; data: AnyVector }[] = dir
    ? readdirSync(dir)
          .filter((n) => n.endsWith('.json'))
          .sort()
          .map((name) => ({
              name,
              data: JSON.parse(readFileSync(join(dir, name), 'utf8')) as AnyVector,
          }))
    : [];

describe('oc-pledge-protocol test vectors', () => {
    if (vectors.length === 0) {
        it.skip('(no test-vectors directory found — set OC_PLEDGE_VECTORS_DIR or sibling-clone oc-pledge-protocol)', () => {
            /* intentionally empty */
        });
        return;
    }

    for (const { name, data } of vectors) {
        describe(name, () => {
            if (STAMP_PUBLISHED_VECTORS.has(name)) {
                it('is refused: stamp_published has no deadline a verifier can check (§3.4.4)', async () => {
                    await expectStampPublishedRefused(data);
                });
                return;
            }
            it(data.description, async () => {
                await runVector(name, data);
            });

            const sc = data.signature_check;
            if (sc) {
                it(`the real BIP-322 verifier ${sc.expected.outcome === 'ACCEPT' ? 'accepts' : 'refuses'} the ${sc.address_type} signature`, async () => {
                    const env = data.expected['envelope'] as PledgeEnvelope;
                    expect(sc.signed_message).toBe(data.expected['pledge_id']);
                    expect(sc.signed_message).toBe(env.id);
                    const r = await verifyPledge({ envelope: env, verifyBip322: realBip322 });
                    if (sc.expected.outcome === 'ACCEPT') expect(r.ok).toBe(true);
                    else expect(r).toMatchObject({ ok: false, code: sc.expected.error_code });
                });
            }
        });
    }

    for (const { name, data } of vectors.filter(({ data }) => data.key_holder_check)) {
        it(`${name} — with key holders checked`, async () => {
            await runKeyHolderVector(data);
        });
    }

    for (const { name, data } of vectors.filter(({ data }) => data.wallet_link_check)) {
        it(`${name} — with wallet links read`, async () => {
            const wl = data.wallet_link_check!;
            const linkedNow = (wallet: string, swearer: string) =>
                wallet === wl.wallet_link.wallet && swearer === wl.wallet_link.swearer && wl.wallet_link.verdict.accept;
            await runBondVector(data, { linkedNow, expected: wl.expected });
        });
    }

    it('wallet-link vectors accept a linked wallet and refuse one linked elsewhere', () => {
        const ws = vectors.flatMap(({ data }) => (data.wallet_link_check ? [data.wallet_link_check] : []));
        expect(ws.some((w) => w.wallet_link.verdict.accept && w.expected.ok)).toBe(true);
        expect(
            ws.some((w) => !w.wallet_link.verdict.accept && !w.expected.ok && w.expected.code === 'E_BOND_ADDRESS_MISMATCH'),
        ).toBe(true);
    });

    it('key-holder vectors refuse a pledge, ignore a refused outcome, and leave unread pledges and outcomes unchecked', () => {
        const ks = vectors.flatMap(({ data }) => (data.key_holder_check ? [data.key_holder_check] : []));
        expect(ks.some((k) => 'error' in k.expected && k.expected.error === 'E_PLEDGE_KEY_HOLDER_REFUSED')).toBe(true);
        const unchecked = ks.filter((k) => 'state' in k.expected && k.expected.state === 'unchecked');
        expect(unchecked.some((k) => k.pledge.verdict.reason === 'unread')).toBe(true);
        expect(unchecked.some((k) => k.outcomes?.some((o) => o.verdict.reason === 'unread'))).toBe(true);
        expect(ks.some((k) => k.outcomes?.some((o) => !o.verdict.accept && o.verdict.reason !== 'unread'))).toBe(true);
        expect(ks.some((k) => k.abandonment?.verdict.accept)).toBe(true);
    });

    it('every envelope id in the vectors is the hash of its own bytes, rejected ones included', () => {
        const kinds = new Set<string>();
        for (const { name, data } of vectors) {
            walkEnvelopes(data, (env, kind, id) => {
                expect(id, `${name}: ${kind} envelope ${String(env['id'])}`).toBe(env['id']);
                kinds.add(kind);
            });
        }
        expect(kinds).toEqual(new Set(['pledge', 'outcome', 'abandonment']));
    });

    it('signed vectors cover every address type, and one tampered signature is refused', () => {
        const checks = vectors.flatMap(({ data }) => (data.signature_check ? [data.signature_check] : []));
        const accepted = checks.filter((c) => c.expected.outcome === 'ACCEPT').map((c) => c.address_type);
        expect(new Set(accepted)).toEqual(new Set(['p2pkh', 'p2sh_p2wpkh', 'p2wpkh', 'p2tr']));
        expect(checks.some((c) => c.expected.outcome === 'REJECT')).toBe(true);
    });
});

// Positive vectors before OC Pledge 3.0.0, which retires them; until the spec
// drops them, each must be refused, whatever the vector says (§3.4.4).
// Every object with an id and a pledge's, outcome's or abandonment's fields, with the id of its bytes.
function walkEnvelopes(o: unknown, f: (env: Record<string, unknown>, kind: string, id: string) => void): void {
    if (Array.isArray(o)) return o.forEach((v) => walkEnvelopes(v, f));
    if (!o || typeof o !== 'object') return;
    const e = o as Record<string, unknown>;
    if (typeof e['id'] === 'string') {
        if (e['swearer'] && typeof e['swearer'] === 'object' && 'nonce' in e) {
            f(e, 'pledge', computePledgeId(pledgeCanonicalInputFromEnvelope(e as unknown as PledgeEnvelope)));
        } else if ('outcome' in e && 'pledge_id' in e) {
            f(e, 'outcome', computeOutcomeId(e as unknown as OutcomeCanonicalInput));
        } else if ('abandoned_at' in e && 'pledge_id' in e) {
            f(e, 'abandonment', computeAbandonmentId(e as unknown as AbandonmentCanonicalInput));
        }
    }
    Object.values(e).forEach((v) => walkEnvelopes(v, f));
}

const STAMP_PUBLISHED_VECTORS = new Set([
    'v02-pledge-stamp-published.json',
    'v09-pledge-edge-same-time.json',
    'v12-outcome-kept-stamp-published.json',
]);

async function expectStampPublishedRefused(vec: AnyVector) {
    const env = vec.expected['envelope'];
    const r =
        vec.kind === 'pledge'
            ? await verifyPledge({
                  envelope: env as PledgeEnvelope,
                  skipSignatureVerification: true,
                  skipDelegationVerification: true,
              })
            : await verifyOutcome({
                  envelope: env as OutcomeEnvelope,
                  skipSignatureVerification: true,
                  skipResolverAuthorization: true,
              });
    expect(r).toMatchObject({
        ok: false,
        code: vec.kind === 'pledge' ? 'E_PLEDGE_MALFORMED' : 'E_OUTCOME_MALFORMED',
        message: expect.stringMatching(/^E_RESOLUTION_NONDETERMINISTIC: stamp_published is refused/),
    });
}

async function runVector(name: string, vec: AnyVector) {
    if (vec.kind === 'pledge') return runPledgeVector(vec);
    if (vec.kind === 'pledge-outcome') return runOutcomeVector(vec);
    if (vec.kind === 'pledge-abandonment') return runAbandonmentVector(vec);
    if (vec.kind === 'bond-verification') return runBondVector(vec);
    if (vec.kind === 'state-transition') return runStateTransitionVector(vec);
    if (vec.kind === 'malformed-input') return runMalformedVector(vec);
    if (vec.kind === 'scope-check') return runScopeCheckVector(vec);
    throw new Error(`unknown vector kind in ${name}: ${vec.kind}`);
}

// ─── Shape A — pledge envelope vectors ───────────────────────────────────────

async function runPledgeVector(vec: AnyVector) {
    const i = vec.inputs;
    const expected = vec.expected;

    const canon = pledgeCanonFromInputs(i);

    const msg = canonicalPledgeMessage(canon);
    expect(msg).toBe(expected['canonical_message']);

    const bytes = new TextEncoder().encode(msg).byteLength;
    expect(bytes).toBe(expected['canonical_message_bytes_len']);

    const id = computePledgeId(canon);
    expect(id).toBe(expected['pledge_id']);

    const env = expected['envelope'] as PledgeEnvelope;
    expect(env.id).toBe(id);

    // Envelope conformance only: vectors carry no resolvable delegation.
    const r = await verifyPledge({
        envelope: env,
        skipSignatureVerification: true,
        skipDelegationVerification: true,
    });
    if (!r.ok) {
        throw new Error(`verifyPledge() failed for declared envelope: ${r.code} ${r.message}`);
    }
    expect(r.id).toBe(id);
}

function pledgeCanonFromInputs(i: Record<string, unknown>): PledgeCanonicalInput {
    return {
        swearer: i['swearer'] as string,
        proposition: i['proposition'] as string,
        resolution: i['resolution'] as PledgeCanonicalInput['resolution'],
        resolves_at: i['resolves_at'] as PledgeCanonicalInput['resolves_at'],
        expires_at: i['expires_at'] as string,
        bond: i['bond'] as PledgeCanonicalInput['bond'],
        counterparty: (i['counterparty'] ?? null) as string | null,
        dispute: i['dispute'] as PledgeCanonicalInput['dispute'],
        remediation: 'breach_recorded',
        sworn_at: i['sworn_at'] as string,
        nonce: i['nonce'] as string,
    };
}

// ─── Shape A — outcome envelope vectors ──────────────────────────────────────

async function runOutcomeVector(vec: AnyVector) {
    const i = vec.inputs;
    const expected = vec.expected;

    const canon: OutcomeCanonicalInput = {
        pledge_id: i['pledge_id'] as string,
        outcome: i['outcome'] as OutcomeCanonicalInput['outcome'],
        resolved_at: i['resolved_at'] as string,
        resolved_by: i['resolved_by'] as string,
        evidence: i['evidence'] as OutcomeCanonicalInput['evidence'],
        dispute_window_ends_at: i['dispute_window_ends_at'] as string,
    };

    const msg = canonicalOutcomeMessage(canon);
    expect(msg).toBe(expected['canonical_message']);

    const bytes = new TextEncoder().encode(msg).byteLength;
    expect(bytes).toBe(expected['canonical_message_bytes_len']);

    const id = computeOutcomeId(canon);
    expect(id).toBe(expected['outcome_id']);

    const env = expected['envelope'] as OutcomeEnvelope;
    expect(env.id).toBe(id);

    const r = await verifyOutcome({ envelope: env, skipSignatureVerification: true, skipResolverAuthorization: true });
    if (!r.ok) {
        throw new Error(`verifyOutcome() failed for declared envelope: ${r.code} ${r.message}`);
    }
    expect(r.id).toBe(id);
}

// ─── Shape A — abandonment envelope vectors ──────────────────────────────────

async function runAbandonmentVector(vec: AnyVector) {
    const i = vec.inputs;
    const expected = vec.expected;

    const canon: AbandonmentCanonicalInput = {
        pledge_id: i['pledge_id'] as string,
        abandoned_at: i['abandoned_at'] as string,
        reason: i['reason'] as string,
    };

    const msg = canonicalAbandonmentMessage(canon);
    expect(msg).toBe(expected['canonical_message']);

    const bytes = new TextEncoder().encode(msg).byteLength;
    expect(bytes).toBe(expected['canonical_message_bytes_len']);

    const id = computeAbandonmentId(canon);
    expect(id).toBe(expected['abandonment_id']);

    const env = expected['envelope'] as AbandonmentEnvelope;
    expect(env.id).toBe(id);

    // Envelope conformance only: abandonment vectors carry a pledge_id, not a pledge.
    const r = await verifyAbandonment({
        envelope: env,
        skipSignatureVerification: true,
        skipPledgeBinding: true,
    });
    if (!r.ok) {
        throw new Error(
            `verifyAbandonment() failed for declared envelope: ${r.code} ${r.message}`,
        );
    }
    expect(r.id).toBe(id);
}

// ─── Shape B — bond verification vectors ─────────────────────────────────────
//
// Vector inputs (v18-v20):
//   inputs.bond                = pledge.bond record (attestation_id/min_sats/min_days)
//   inputs.attestation_resolved = simulated chain lookup result
//                                 { sats_bonded, days_unspent, address,
//                                   valid_at_block, [spent_at_block] }
//   inputs.resolves_at_block    = pledge resolves_at.block (the verification
//                                 moment in the vector)
//
// We synthesize a minimal PledgeEnvelope (only fields verifyBond reads) and
// a simulated AttestationLookup that returns the vector's attestation_resolved
// (with utxo_spent_at_or_before_now derived from spent_at_block).

async function runBondVector(
    vec: AnyVector,
    opts: { linkedNow?: (wallet: string, swearer: string) => boolean; expected?: Record<string, unknown> } = {},
) {
    const i = vec.inputs;
    const expected = opts.expected ?? vec.expected;
    const bond = i['bond'] as PledgeBond;
    const resolvesAtBlock = i['resolves_at_block'] as number;
    const attest = i['attestation_resolved'] as
        | {
              sats_bonded: number;
              days_unspent: number;
              address: string;
              valid_at_block: number;
              spent_at_block?: number;
          }
        | null;

    // Synthesize a PledgeEnvelope skeleton — verifyBond only reads
    // pledge.bond and pledge.swearer.address. A vector names its swearer, or
    // the swearer is the attestation's address.
    const swearerAddress = (i['swearer_address'] as string | undefined) ?? attest?.address ?? '';
    const pledge: PledgeEnvelope = {
        v: ENVELOPE_VERSION,
        kind: 'pledge',
        id: '0'.repeat(64),
        swearer: { address: swearerAddress, alg: 'bip322' },
        proposition: 'synthetic',
        resolution: { mechanism: 'chain_state' as ResolutionMechanism, query: 'synthetic' },
        resolves_at: { block: resolvesAtBlock },
        expires_at: '2099-01-01T00:00:00Z',
        bond,
        counterparty: null,
        dispute: { mechanism: null, params: null },
        remediation: 'breach_recorded',
        sworn_at: '2026-01-01T00:00:00Z',
        nonce: '0'.repeat(32),
        sig: { alg: 'bip322', pubkey: swearerAddress, value: 'AAAA' },
    };

    // Vectors that list the address's coins are aged here, over the amount
    // verifyBond asks the lookup for.
    const utxos = i['utxos'] as VectorUtxo[] | undefined;
    const lookup: AttestationLookup = async (_id, now, coverSats) =>
        attest === null
            ? null
            : {
                  address: attest.address,
                  sats_bonded: attest.sats_bonded,
                  days_unspent: utxos ? daysCovering(utxos, coverSats, now) : attest.days_unspent,
                  utxo_spent_at_or_before_now:
                      attest.spent_at_block !== undefined &&
                      attest.spent_at_block <= attest.valid_at_block,
              };

    const r = await verifyBond({
        pledge,
        now: (i['now'] as string | undefined) ?? '2026-12-31T00:00:00Z',
        lookup,
        ...(opts.linkedNow ? { linkedNow: opts.linkedNow } : {}),
    });

    const expectedOk = expected['ok'] as boolean;
    const expectedCode = expected['code'] as string | null;

    expect(r.ok).toBe(expectedOk);
    if (!r.ok && expectedCode !== null) {
        expect(r.code).toBe(expectedCode);
    }
    if (r.ok && expected['days_unspent'] !== undefined) {
        expect(r.days_unspent).toBe(expected['days_unspent']);
    }
}

interface VectorUtxo {
    txid: string;
    vout: number;
    value: number;
    block_height: number;
    block_time: number;
}

// SPEC §8: oldest first until the sum reaches `cover`; the youngest taken sets the age.
function daysCovering(utxos: VectorUtxo[], cover: number, nowIso: string): number {
    const sorted = [...utxos].sort(
        (a, b) => a.block_height - b.block_height || a.txid.localeCompare(b.txid) || a.vout - b.vout,
    );
    let sum = 0;
    let youngest = 0;
    for (const u of sorted) {
        sum += u.value;
        youngest = Math.max(youngest, u.block_time);
        if (sum >= cover) break;
    }
    return Math.floor((Date.parse(nowIso) / 1000 - youngest) / 86_400);
}

// ─── Shape B — state-transition vectors ──────────────────────────────────────
//
// Two sub-shapes share kind="state-transition":
//   1. Bilateral (v21, v22): inputs.outcomes is an array of
//      { author, outcome, resolved_at } shorthands. Synthesize OutcomeEnvelope
//      stubs and feed first as primary, rest as contradictoryOutcomes.
//   2. Standard (v23-v27, v47-v50): inputs.pledge + inputs.outcome_envelope (or
//      null) or inputs.outcome_envelopes (several, in any order) +
//      inputs.abandonment_envelope (or null) + inputs.now.

async function runStateTransitionVector(vec: AnyVector) {
    const i = vec.inputs;
    const expected = vec.expected;
    const expectedState = expected['state'] as string;

    // Sub-shape 1 — bilateral
    if (Array.isArray(i['outcomes'])) {
        const outcomes = i['outcomes'] as Array<{
            author: string;
            outcome: 'kept' | 'broken' | 'expired_unresolved' | 'disputed';
            resolved_at: string;
        }>;
        const pledgeId = i['pledge_id'] as string;
        const now = i['now'] as string;

        // For bilateral vectors we don't have the full pledge envelope —
        // classifyState only reads pledge.expires_at and pledge.resolves_at
        // when neither outcome nor abandonment is set; here outcomes are
        // present so the pledge fields don't load-bear. Use a synthetic
        // pledge with non-load-bearing dates.
        const pledge = syntheticPledge(pledgeId, '2099-01-01T00:00:00Z');
        const stubOutcomes = outcomes.map((o) =>
            outcomeStub(pledgeId, o.outcome, o.resolved_at),
        );
        const state = classifyState({
            pledge,
            outcome: stubOutcomes[0]!,
            abandonment: null,
            now,
            contradictoryOutcomes: stubOutcomes.slice(1),
        });
        expect(state).toBe(expectedState);
        return;
    }

    // Sub-shape 2 — standard
    const pledgeInputs = i['pledge'] as Record<string, unknown>;
    const pledge = pledgeEnvelopeFromInputs(pledgeInputs);

    const outcomeInputs = i['outcome_envelope'] as Record<string, unknown> | null;
    const manyOutcomes = (i['outcome_envelopes'] as Record<string, unknown>[] | undefined)?.map(
        outcomeEnvelopeFromInputs,
    );
    const outcome = manyOutcomes
        ? (manyOutcomes[0] ?? null)
        : outcomeInputs
          ? outcomeEnvelopeFromInputs(outcomeInputs)
          : null;
    const contradictoryOutcomes = manyOutcomes?.slice(1);

    const abandonmentInputs = i['abandonment_envelope'] as Record<string, unknown> | null;
    const built = abandonmentInputs
        ? abandonmentEnvelopeFromInputs(abandonmentInputs, pledge.swearer.address)
        : null;
    // §11.10: only an abandonment that verifies against this pledge enters §4.4.
    const abandonment =
        built &&
        (
            await verifyAbandonment({
                envelope: built,
                pledge: pledgeCanonFromInputs(pledgeInputs),
                skipSignatureVerification: true,
            })
        ).ok
            ? built
            : null;

    const now = i['now'] as string;
    const chainHeight = i['chain_height'] as number | undefined;
    const chain =
        chainHeight !== undefined
            ? { tip_height: chainHeight, tip_time: now }
            : undefined;

    const state = classifyState({ pledge, outcome, abandonment, now, chain, contradictoryOutcomes });
    expect(state).toBe(expectedState);
    // The order outcomes arrive in does not change the state (§4.4).
    if (manyOutcomes && manyOutcomes.length > 1) {
        const reversed = [...manyOutcomes].reverse();
        expect(
            classifyState({
                pledge,
                outcome: reversed[0]!,
                abandonment,
                now,
                chain,
                contradictoryOutcomes: reversed.slice(1),
            }),
        ).toBe(expectedState);
    }
}

// ─── Shape B with key_holder_check — v78-v83 ─────────────────────────────────
//
// The pledge, each outcome and the abandonment are verified with a judge that
// answers from the block, then classified with their checks: a refused
// envelope fails its check and is left out, and any unread one makes the
// state unchecked (SPEC §9.1 steps 4, 6, 7; §11 item 16).
async function runKeyHolderVector(vec: AnyVector) {
    const k = vec.key_holder_check!;
    const i = vec.inputs;
    const blocks = [k.pledge, ...(k.outcomes ?? []), ...(k.abandonment ? [k.abandonment] : [])];
    // One verdict per signer and evidence, from one set of records per signer: what a real judge can give.
    const answers = new Map<string, KeyHolderVerdict>();
    for (const b of blocks) {
        const prev = answers.get(b.signer);
        if (prev) expect(prev).toEqual(b.verdict);
        answers.set(b.signer, b.verdict);
        expect(b.evidence).toEqual({});
    }
    const asked: string[] = [];
    const keyHolder = async (address: string, evidence: object) => {
        expect(evidence).toEqual({});
        asked.push(address);
        const v = answers.get(address);
        if (!v) throw new Error(`not in the vector: ${address}`);
        return v;
    };

    const pledgeInputs = i['pledge'] as Record<string, unknown>;
    const pledge = pledgeEnvelopeFromInputs(pledgeInputs);
    const canon = pledgeCanonFromInputs(pledgeInputs);
    const p = await verifyPledge({ envelope: pledge, skipSignatureVerification: true, skipDelegationVerification: true, keyHolder });
    expect(asked).toEqual([k.pledge.signer]);
    if ('error' in k.expected) {
        expect(p).toMatchObject({ ok: false, code: k.expected.error });
        return;
    }
    if (!p.ok) throw new Error(`${p.code}: ${p.message}`);
    const checks: KeyHolderCheck[] = [p.keyHolder];

    const outcomeInputs = (i['outcome_envelopes'] as Record<string, unknown>[] | undefined) ??
        (i['outcome_envelope'] ? [i['outcome_envelope'] as Record<string, unknown>] : []);
    expect(outcomeInputs.length).toBe(k.outcomes?.length ?? 0);
    const outcomes: OutcomeEnvelope[] = [];
    for (const [n, o] of outcomeInputs.entries()) {
        const built = outcomeEnvelopeFromInputs(o);
        const env: OutcomeEnvelope =
            built.resolved_by === 'deterministic' ? built : { ...built, sig: { alg: 'bip322', pubkey: built.resolved_by, value: 'AAAA' } };
        expect(env.resolved_by).toBe(k.outcomes![n]!.signer);
        const r = await verifyOutcome({ envelope: env, pledge: canon, skipSignatureVerification: true, keyHolder });
        const refused = !k.outcomes![n]!.verdict.accept && k.outcomes![n]!.verdict.reason !== 'unread';
        if (refused) {
            expect(r).toMatchObject({ ok: false, code: 'E_OUTCOME_KEY_HOLDER_REFUSED' });
            continue;
        }
        if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
        checks.push(r.keyHolder);
        outcomes.push(env);
    }

    const abandonmentInputs = i['abandonment_envelope'] as Record<string, unknown> | null;
    expect(Boolean(abandonmentInputs)).toBe(Boolean(k.abandonment));
    let abandonment: AbandonmentEnvelope | null = null;
    if (abandonmentInputs) {
        const env = abandonmentEnvelopeFromInputs(abandonmentInputs, pledge.swearer.address);
        expect(env.sig.pubkey).toBe(k.abandonment!.signer);
        const r = await verifyAbandonment({ envelope: env, pledge: canon, skipSignatureVerification: true, keyHolder });
        if (!k.abandonment!.verdict.accept && k.abandonment!.verdict.reason !== 'unread') {
            expect(r).toMatchObject({ ok: false, code: 'E_ABANDONMENT_KEY_HOLDER_REFUSED' });
        } else {
            if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
            checks.push(r.keyHolder);
            abandonment = env;
        }
    }
    expect(asked.sort()).toEqual(blocks.map((b) => b.signer).sort());

    const now = i['now'] as string;
    const chainHeight = i['chain_height'] as number | undefined;
    const chain = chainHeight !== undefined ? { tip_height: chainHeight, tip_time: now } : undefined;
    const state = classifyState({
        pledge,
        outcome: outcomes[0] ?? null,
        abandonment,
        now,
        chain,
        contradictoryOutcomes: outcomes.slice(1),
        keyHolders: checks,
    });
    expect(state).toBe(k.expected.state);
    // Accepted throughout, the state is the one a verifier without key holders gets; otherwise it moves.
    if (blocks.every((b) => b.verdict.accept)) expect(state).toBe(vec.expected['state']);
    else expect(state).not.toBe(vec.expected['state']);
}

function pledgeEnvelopeFromInputs(p: Record<string, unknown>): PledgeEnvelope {
    const canon = pledgeCanonFromInputs(p);
    const id = computePledgeId(canon);
    return {
        v: ENVELOPE_VERSION,
        kind: 'pledge',
        id,
        swearer: { address: canon.swearer, alg: 'bip322' },
        proposition: canon.proposition,
        resolution: canon.resolution,
        resolves_at: canon.resolves_at,
        expires_at: canon.expires_at,
        bond: canon.bond,
        counterparty: canon.counterparty,
        dispute: canon.dispute,
        remediation: 'breach_recorded',
        sworn_at: canon.sworn_at,
        nonce: canon.nonce,
        sig: { alg: 'bip322', pubkey: canon.swearer, value: 'AAAA' },
    };
}

function outcomeEnvelopeFromInputs(o: Record<string, unknown>): OutcomeEnvelope {
    const canon: OutcomeCanonicalInput = {
        pledge_id: o['pledge_id'] as string,
        outcome: o['outcome'] as OutcomeCanonicalInput['outcome'],
        resolved_at: o['resolved_at'] as string,
        resolved_by: o['resolved_by'] as string,
        evidence: o['evidence'] as OutcomeCanonicalInput['evidence'],
        dispute_window_ends_at: o['dispute_window_ends_at'] as string,
    };
    const id = computeOutcomeId(canon);
    return {
        v: ENVELOPE_VERSION,
        kind: 'pledge-outcome',
        id,
        ...canon,
        sig: null,
    };
}

function abandonmentEnvelopeFromInputs(
    a: Record<string, unknown>,
    swearerAddress: string,
): AbandonmentEnvelope {
    const canon: AbandonmentCanonicalInput = {
        pledge_id: a['pledge_id'] as string,
        abandoned_at: a['abandoned_at'] as string,
        reason: a['reason'] as string,
    };
    const id = computeAbandonmentId(canon);
    return {
        v: ENVELOPE_VERSION,
        kind: 'pledge-abandonment',
        id,
        ...canon,
        sig: { alg: 'bip322', pubkey: swearerAddress, value: 'AAAA' },
    };
}

function syntheticPledge(pledgeId: string, expiresAt: string): PledgeEnvelope {
    return {
        v: ENVELOPE_VERSION,
        kind: 'pledge',
        id: pledgeId,
        swearer: { address: 'bc1qsynthetic', alg: 'bip322' },
        proposition: 'synthetic',
        resolution: { mechanism: 'chain_state', query: 'synthetic' },
        resolves_at: { time: '2099-01-01T00:00:00Z' },
        expires_at: expiresAt,
        bond: { attestation_id: '0'.repeat(64), min_sats: 0, min_days: 0 },
        counterparty: null,
        dispute: { mechanism: null, params: null },
        remediation: 'breach_recorded',
        sworn_at: '2026-01-01T00:00:00Z',
        nonce: '0'.repeat(32),
        sig: { alg: 'bip322', pubkey: 'bc1qsynthetic', value: 'AAAA' },
    };
}

function outcomeStub(
    pledgeId: string,
    outcome: 'kept' | 'broken' | 'expired_unresolved' | 'disputed',
    resolvedAt: string,
): OutcomeEnvelope {
    return {
        v: ENVELOPE_VERSION,
        kind: 'pledge-outcome',
        id: '0'.repeat(64),
        pledge_id: pledgeId,
        outcome,
        resolved_at: resolvedAt,
        resolved_by: 'deterministic',
        evidence: { mechanism: 'chain_state', result: 'synthetic', witness: 'synthetic' },
        // The shorthand names no window; its outcomes meet inside one (§4.4).
        dispute_window_ends_at: '2099-01-01T00:00:00Z',
        sig: null,
    };
}

// ─── Shape B — delegation scope check (v46) ──────────────────────────────────

function runScopeCheckVector(vec: AnyVector) {
    const cases = vec.inputs['cases'] as {
        note: string;
        pledge: PledgeEnvelope;
        scopes: string[];
    }[];
    const expected = vec.expected['cases'] as Record<string, unknown>[];
    expect(cases.length).toBe(expected.length);
    cases.forEach((c, i) => {
        const r = checkPledgeCreateScope(c.pledge, {
            principal: 'bc1qprincipal',
            agent: 'bc1qagent',
            scopes: c.scopes,
            expires_at: '2027-01-01T00:00:00Z',
        });
        const got = r.ok
            ? { ok: true, matched_scope: r.matched_scope }
            : { ok: false, code: r.code };
        expect(got, c.note).toEqual(expected[i]);
    });
}

// ─── Shape C — malformed-input vectors ───────────────────────────────────────

async function runMalformedVector(vec: AnyVector) {
    const i = vec.inputs;
    const expected = vec.expected;
    const expectedError = expected['error'] as string;

    // v41: an outcome envelope that verification MUST refuse, and its twin with
    // the same bytes that verifies.
    if (i['outcome_envelope']) {
        const env = i['outcome_envelope'] as OutcomeEnvelope;
        const r = await verifyOutcome({
            envelope: env,
            skipSignatureVerification: true,
            skipResolverAuthorization: true,
        });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.code).toBe(expectedError);
        const twin = i['twin'] as OutcomeEnvelope | undefined;
        if (twin) {
            expect(twin.id).toBe(env.id);
            const t = await verifyOutcome({
                envelope: twin,
                skipSignatureVerification: true,
                skipResolverAuthorization: true,
            });
            expect(t.ok).toBe(expected['twin_verifies']);
        }
        return;
    }

    // v33, v42-v44: a whole envelope that verification MUST refuse, and for
    // v42/v43 its twin with the same bytes that verifies.
    if (i['envelope']) {
        const env = i['envelope'] as PledgeEnvelope;
        const r = await verifyPledge({
            envelope: env,
            skipSignatureVerification: true,
            skipDelegationVerification: true,
        });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.code).toBe(expectedError);
        const twin = i['twin'] as PledgeEnvelope | undefined;
        if (twin) {
            expect(twin.id).toBe(env.id);
            const t = await verifyPledge({
                envelope: twin,
                skipSignatureVerification: true,
                skipDelegationVerification: true,
            });
            expect(t.ok).toBe(expected['twin_verifies']);
        }
        return;
    }

    // v28: empty-nonce pledge. Build the canonical input from the vector's
    // fields and assert createPledge() throws PledgeError with the SPEC error
    // code (E_PLEDGE_MALFORMED).
    const canon = pledgeCanonFromInputs(i);

    let thrown: PledgeError | null = null;
    try {
        await createPledge({
            ...canon,
            swornAt: canon.sworn_at,
            nonce: canon.nonce,
            remediation: canon.remediation,
            swearerSigner: {
                address: canon.swearer,
                signMessage: async () => 'NEVER_REACHED',
            },
        });
    } catch (e) {
        if (e instanceof PledgeError) thrown = e;
        else throw e;
    }

    expect(thrown).not.toBeNull();
    expect(thrown!.code).toBe(expectedError);
}
