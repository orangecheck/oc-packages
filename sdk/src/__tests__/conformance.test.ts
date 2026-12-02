/**
 * Conformance tests — SDK must agree with the normative vectors published
 * at github.com/orangecheck/oc-attest-protocol/tree/main/conformance/vectors.
 *
 * A failure here means the SDK's output has drifted from the spec. Either
 * the spec moved (re-run `node conformance/generate.mjs` in oc-protocol and
 * re-vendor) or the SDK broke.
 *
 * Vectors are vendored under ./vectors/ so the suite runs offline. To pull
 * the latest set from the protocol repo:
 *
 *   cd packages/sdk
 *   curl -sL https://api.github.com/repos/orangecheck/oc-attest-protocol/contents/conformance/vectors \
 *     | jq -r '.[] | .download_url' \
 *     | xargs -I{} curl -sL {} -o src/__tests__/vectors/$(basename {})
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { hexToBytes } from '@noble/hashes/utils.js';
import { verifySignature } from '@orangecheck/bip322';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    bondFloors,
    bondId,
    bondNullifier,
    buildBondMessage,
    buildCanonicalMessage,
    computeScore,
    formatIdentities,
    generateAttestationId,
    issueChallenge,
    parseBondMessage,
    readBondExtension,
    verify,
    verifyBondSignature,
    verifyChallenge,
    type BondFields,
    type KeyHolderEvidence,
    type KeyHolderVerdict,
    type StatusCode,
} from '../index';

const VECTORS_DIR = join(__dirname, 'vectors');

type Vector = {
    id: string;
    category: string;
    description: string;
    input: Record<string, unknown>;
    expected: Record<string, unknown>;
};

function loadVectors(): Vector[] {
    return readdirSync(VECTORS_DIR)
        .filter((f) => f.startsWith('tv') && f.endsWith('.json'))
        .sort()
        .map((f) => JSON.parse(readFileSync(join(VECTORS_DIR, f), 'utf8')) as Vector);
}

function toHex(u: Uint8Array): string {
    let out = '';
    for (const b of u) out += b.toString(16).padStart(2, '0');
    return out;
}

const vectors = loadVectors();

describe('conformance: canonical message format', () => {
    for (const v of vectors.filter((x) => x.category === 'canonical_message')) {
        it(`${v.id}: ${v.description}`, () => {
            const input = v.input as {
                address: string;
                identities?: Array<{ protocol: string; identifier: string }>;
                extensions?: Record<string, string>;
                nonce: string;
                issued_at: string;
            };
            const msg = buildCanonicalMessage(
                { address: input.address, identities: input.identities ?? [] },
                input.extensions ?? {},
                { nonce: input.nonce, issuedAt: input.issued_at }
            );
            expect(msg).toBe(v.expected.message);
        });
    }
});

describe('conformance: identities_format', () => {
    for (const v of vectors.filter((x) => x.category === 'identities_format')) {
        it(`${v.id}: ${v.description}`, () => {
            const input = v.input as {
                identities: Array<{ protocol: string; identifier: string }>;
            };
            expect(formatIdentities(input.identities)).toBe(v.expected.formatted);
        });
    }
});

describe('conformance: attestation_id', () => {
    for (const v of vectors.filter((x) => x.category === 'attestation_id')) {
        it(`${v.id}: ${v.description} — sync sha256 path`, () => {
            const msg = v.input.message as string;
            // Synchronous check using @noble/hashes so the test is
            // implementation-agnostic and doesn't rely on a particular
            // platform's webcrypto availability.
            const id = toHex(sha256(new TextEncoder().encode(msg)));
            expect(id).toBe(v.expected.attestation_id);
        });

        it(`${v.id}: ${v.description} — generateAttestationId()`, async () => {
            const msg = v.input.message as string;
            const id = await generateAttestationId(msg);
            expect(id).toBe(v.expected.attestation_id);
        });
    }
});

describe('conformance: score_v0', () => {
    for (const v of vectors.filter((x) => x.category === 'score_v0')) {
        it(`${v.id}: ${v.description}`, () => {
            const input = v.input as { sats_bonded: number; days_unspent: number };
            const score = computeScore(input.sats_bonded, input.days_unspent, {
                algorithm: 'v0',
            }) as number;
            expect(score).toBe(v.expected.score_v0);
        });
    }
});

describe('conformance: reject', () => {
    for (const v of vectors.filter((x) => x.category === 'reject')) {
        it(`${v.id}: ${v.description}`, () => {
            const input = v.input as {
                identities: Array<{ protocol: string; identifier: string }>;
            };
            const reason = String(v.expected.reason_contains);
            // formatIdentities is the earliest place the SDK enforces the
            // format rules — if it rejects, the whole canonical pipeline
            // rejects, so that's what we assert against.
            expect(() => formatIdentities(input.identities)).toThrowError(
                new RegExp(reason, 'i')
            );
        });
    }
});

describe('conformance: bip322_signature', () => {
    // Real BIP-322 verification through the same verifier the SDK uses. A
    // passing tv21/tv22 proves it accepts valid signatures produced by
    // bip322-js's Signer; a passing tv23 proves it rejects a tampered one.
    for (const v of vectors.filter((x) => x.category === 'bip322_signature')) {
        it(`${v.id}: ${v.description}`, () => {
            const input = v.input as {
                address: string;
                message: string;
                signature: string;
                scheme: string;
            };
            const expected = v.expected as { valid: boolean };
            expect(verifySignature(input.address, input.message, input.signature)).toBe(
                expected.valid
            );
        });
    }
});

type KeyHolderCase = { evidence: KeyHolderEvidence; verdict: KeyHolderVerdict; code: string | null };

describe('conformance: key_holder_check (SPEC §7.1 step 4, Appendix A.3)', () => {
    // The vector supplies the verdict KEY-HOLDER §8 gives; the SDK turns it into the code.
    // An accepted attestation goes on to read the chain, stubbed here with no coins.
    beforeEach(() => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }))
        );
    });
    afterEach(() => vi.unstubAllGlobals());

    const judged = vectors.filter((x) => (x as { key_holder_check?: unknown }).key_holder_check);
    it('tv38 to tv41 carry key_holder_check, every one a bip322_signature vector', () => {
        expect(judged.map((v) => [v.id, v.category])).toEqual(
            ['tv38', 'tv39', 'tv40', 'tv41'].map((id) => [id, 'bip322_signature'])
        );
    });

    for (const v of judged) {
        const input = v.input as { address: string; message: string; signature: string };
        const kc = (v as unknown as { key_holder_check: KeyHolderCase | { cases: KeyHolderCase[] } }).key_holder_check;
        const challenge = input.message.startsWith('orangecheck-auth\n');
        const cases = 'cases' in kc ? kc.cases : [kc];
        it.each(cases.map((c) => [c.verdict.reason, c] as const))(`${v.id}: %s gives the vector's code`, async (_, c) => {
            const calls: [string, KeyHolderEvidence][] = [];
            const keyHolder = async (address: string, evidence: KeyHolderEvidence) => (calls.push([address, evidence]), c.verdict);
            if (challenge) {
                const r = await verifyChallenge({
                    message: input.message,
                    signature: input.signature,
                    now: new Date('2026-04-22T12:01:00Z'),
                    keyHolder,
                    ...(c.evidence.live ? { keyHolderLive: true } : {}),
                });
                expect(r.ok ? null : r.reason).toBe(c.code);
                if (c.code === null) expect(r).toMatchObject({ ok: true, reason: 'ok', address: input.address });
            } else {
                const r = await verify({ addr: input.address, msg: input.message, sig: input.signature }, { keyHolder });
                expect(r.codes[0]).toBe(c.code);
                expect(r.ok).toBe(false);
                if (c.code === 'sig_ok_bip322') expect(r.codes).toEqual(['sig_ok_bip322', 'bond_zero']);
                else expect(r.codes).toEqual([c.code]);
            }
            expect(calls).toEqual([[input.address, c.evidence]]);
        });
    }
});

describe('conformance: canonical_form (SPEC §7.1 step 1)', () => {
    // Every signature verifies, so only the canonical checks decide each answer.
    // The control goes on to read the chain, stubbed here with no coins.
    beforeEach(() => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }))
        );
    });
    afterEach(() => vi.unstubAllGlobals());

    for (const v of vectors.filter((x) => x.category === 'canonical_form')) {
        const input = v.input as {
            address: string;
            cases: { name: string; message: string; signature: string; reason: string | null }[];
        };
        const expected = v.expected as { signatures_valid: boolean };
        it.each(input.cases.map((c) => [c.name, c] as const))(`${v.id}: %s`, async (_, c) => {
            expect(verifySignature(input.address, c.message, c.signature)).toBe(expected.signatures_valid);
            const r = await verify({ addr: input.address, msg: c.message, sig: c.signature, scheme: 'bip322' });
            expect(r.codes.includes('decode_error') ? 'decode_error' : null).toBe(c.reason);
        });
    }
});

describe('conformance: challenge_form (SPEC Appendix A.1)', () => {
    // Every signature verifies over the text it covers, so the challenge's form decides each answer.
    for (const v of vectors.filter((x) => x.category === 'challenge_form')) {
        const input = v.input as {
            address: string;
            now: string;
            expected_nonce: string;
            expected_audience: string;
            expected_purpose: string;
            cases: { name: string; message: string; signed?: string; signature: string; reason: string | null }[];
        };
        const expected = v.expected as { signatures_valid: boolean };
        it.each(input.cases.map((c) => [c.name, c] as const))(`${v.id}: %s`, async (_, c) => {
            expect(verifySignature(input.address, c.signed ?? c.message, c.signature)).toBe(expected.signatures_valid);
            const r = await verifyChallenge({
                message: c.message,
                signature: c.signature,
                now: new Date(input.now),
                expectedNonce: input.expected_nonce,
                expectedAudience: input.expected_audience,
                expectedPurpose: input.expected_purpose,
            });
            expect(r.ok ? null : r.reason).toBe(c.reason);
        });
        it(`${v.id}: issueChallenge writes the control`, () => {
            const accepted = input.cases.filter((c) => c.reason === null).map((c) => c.message);
            const control = accepted[0]!;
            const at = (key: string) => new RegExp(`\\n${key}: (\\S+)\\n`).exec(control)![1]!;
            const issuedAt = new Date(at('issued_at'));
            const issued = issueChallenge({
                address: input.address,
                nonce: input.expected_nonce,
                audience: input.expected_audience,
                purpose: input.expected_purpose,
                now: issuedAt,
                ttlSeconds: (Date.parse(at('expires_at')) - issuedAt.getTime()) / 1000,
            });
            expect(new Set(accepted)).toEqual(new Set([issued.message, issued.message.slice(0, -1)]));
        });
    }
});

describe('conformance: value_form (SPEC §2.2)', () => {
    // Every signature verifies, so only the one-line rule decides each answer.
    // The control goes on to read the chain, stubbed here with no coins.
    beforeEach(() => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }))
        );
    });
    afterEach(() => vi.unstubAllGlobals());

    for (const v of vectors.filter((x) => x.category === 'value_form')) {
        const input = v.input as {
            address: string;
            nonce: string;
            issued_at: string;
            cases: {
                name: string;
                identities: { protocol: string; identifier: string }[];
                extensions: Record<string, string>;
                address?: string;
                issued_at?: string;
                message: string;
                signature: string;
                reason: string | null;
            }[];
        };
        const expected = v.expected as { signatures_valid: boolean };
        it.each(input.cases.map((c) => [c.name, c] as const))(`${v.id}: %s`, async (_, c) => {
            expect(verifySignature(input.address, c.message, c.signature)).toBe(expected.signatures_valid);
            const r = await verify({ addr: input.address, msg: c.message, sig: c.signature, scheme: 'bip322' });
            expect(r.codes.includes('decode_error') ? 'decode_error' : null).toBe(c.reason);
            const build = () =>
                buildCanonicalMessage({ address: c.address ?? input.address, identities: c.identities }, c.extensions, {
                    nonce: input.nonce,
                    issuedAt: c.issued_at ?? input.issued_at,
                });
            if (c.reason === null) expect(build()).toBe(c.message);
            else expect(build).toThrow(/one line/);
        });
    }
});

describe('conformance: value_as_written (SPEC §2.2)', () => {
    // Every signature verifies at input.now, so only the padded value decides each answer.
    // Each case that gets that far reads the chain, stubbed here with no coins.
    beforeEach(() => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }))
        );
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });
    const REASONS: StatusCode[] = ['decode_error', 'bad_request', 'aud_mismatch', 'expired', 'bond_malformed'];

    for (const v of vectors.filter((x) => x.category === 'value_as_written')) {
        const input = v.input as {
            address: string;
            nonce: string;
            issued_at: string;
            now: string;
            expected_aud: string;
            cases: {
                name: string;
                identities: { protocol: string; identifier: string }[];
                extensions: Record<string, string>;
                message: string;
                signature: string;
                reason: string | null;
                builder?: 'writes' | 'refuses';
            }[];
        };
        const expected = v.expected as { signatures_valid: boolean };
        it.each(input.cases.map((c) => [c.name, c] as const))(`${v.id}: %s`, async (_, c) => {
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(new Date(input.now));
            expect(verifySignature(input.address, c.message, c.signature)).toBe(expected.signatures_valid);
            const r = await verify(
                { addr: input.address, msg: c.message, sig: c.signature, scheme: 'bip322' },
                { expectedAud: input.expected_aud }
            );
            expect(REASONS.find((code) => r.codes.includes(code)) ?? null).toBe(c.reason);
            const build = () =>
                buildCanonicalMessage({ address: input.address, identities: c.identities }, c.extensions, {
                    nonce: input.nonce,
                    issuedAt: input.issued_at,
                });
            if (c.builder === 'writes') expect(build()).toBe(c.message);
            if (c.builder === 'refuses') expect(build).toThrow(/^invalid (bond|identity identifier)/);
        });
    }
});

describe('conformance: network_prefix (SPEC §7.1 step 3)', () => {
    // Every signature verifies, so only the address's network and the message's decide each answer.
    // Each case that gets that far reads the chain, stubbed here with no coins.
    beforeEach(() => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }))
        );
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });
    const REASONS: StatusCode[] = ['bad_request', 'network_testmode'];

    for (const v of vectors.filter((x) => x.category === 'network_prefix')) {
        const input = v.input as {
            identities: { protocol: string; identifier: string }[];
            nonce: string;
            issued_at: string;
            now: string;
            cases: {
                name: string;
                address: string;
                extensions: Record<string, string>;
                test_mode: boolean;
                message: string;
                signature: string;
                reason: string | null;
                builder: 'writes' | 'refuses';
            }[];
        };
        const expected = v.expected as { signatures_valid: boolean };
        it.each(input.cases.map((c) => [c.name, c] as const))(`${v.id}: %s`, async (_, c) => {
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(new Date(input.now));
            expect(verifySignature(c.address, c.message, c.signature)).toBe(expected.signatures_valid);
            const r = await verify(
                { addr: c.address, msg: c.message, sig: c.signature, scheme: 'bip322' },
                { testMode: c.test_mode }
            );
            expect(REASONS.find((code) => r.codes.includes(code)) ?? null).toBe(c.reason);
            // A control reaches the signature, so nothing before it refused the address.
            if (c.reason === null) expect(r.codes).toContain('sig_ok_bip322');
            const build = () =>
                buildCanonicalMessage({ address: c.address, identities: input.identities }, c.extensions, {
                    nonce: input.nonce,
                    issuedAt: input.issued_at,
                });
            if (c.builder === 'writes') expect(build()).toBe(c.message);
            else expect(build).toThrow(/^invalid network/);
        });
    }
});

describe('conformance: signature_scheme (SPEC §4)', () => {
    // The signature's bytes decide each code, whichever scheme the caller names.
    // Each valid signature goes on to read the chain, stubbed here with no coins.
    beforeEach(() => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }))
        );
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });
    const SIGNATURE_CODES: StatusCode[] = ['sig_ok_bip322', 'sig_ok_legacy', 'sig_invalid', 'sig_unsupported_script'];

    for (const v of vectors.filter((x) => x.category === 'signature_scheme')) {
        const input = v.input as {
            now: string;
            cases: { name: string; address: string; message: string; signature: string; code: StatusCode }[];
        };
        it.each(input.cases.map((c) => [c.name, c] as const))(`${v.id}: %s`, async (_, c) => {
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(new Date(input.now));
            expect(verifySignature(c.address, c.message, c.signature)).toBe(c.code.startsWith('sig_ok_'));
            for (const scheme of ['bip322', 'legacy'] as const) {
                const r = await verify({ addr: c.address, msg: c.message, sig: c.signature, scheme });
                expect(r.codes.filter((code) => SIGNATURE_CODES.includes(code))).toEqual([c.code]);
            }
        });
    }
});

describe('conformance: signed_text (SPEC §4.1)', () => {
    // Each signature covers its case's signed text; the verifier is given its message.
    // Each valid signature goes on to read the chain, stubbed here with no coins.
    beforeEach(() => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }))
        );
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });
    const CODES: StatusCode[] = ['decode_error', 'sig_ok_bip322', 'sig_ok_legacy', 'sig_invalid'];

    for (const v of vectors.filter((x) => x.category === 'signed_text')) {
        const input = v.input as {
            address: string;
            now: string;
            cases: { name: string; message: string; signed?: string; signature: string; code: StatusCode }[];
        };
        it.each(input.cases.map((c) => [c.name, c] as const))(`${v.id}: %s`, async (_, c) => {
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(new Date(input.now));
            expect(verifySignature(input.address, c.signed ?? c.message, c.signature)).toBe(true);
            const r = await verify({ addr: input.address, msg: c.message, sig: c.signature });
            expect(CODES.find((code) => r.codes.includes(code)) ?? null).toBe(c.code);
        });
    }
});

describe('conformance: bond_extension (SPEC §2.2)', () => {
    for (const v of vectors.filter((x) => x.category === 'bond_extension')) {
        const values = v.input.values as string[];
        const bonds = v.expected.bonds as (number | null)[];
        it(`${v.id}: ${v.description}`, () => {
            expect(values.map(readBondExtension)).toEqual(bonds);
        });
        it(`${v.id}: a signer writes only the values that give an amount`, () => {
            values.forEach((value, i) => {
                const build = () =>
                    buildCanonicalMessage(
                        { address: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', identities: [] },
                        { bond: value },
                        { nonce: '0011223344556677889900aabbccddee', issuedAt: '2026-04-22T12:00:00Z' }
                    );
                if (bonds[i] === null) expect(build, value).toThrow(/invalid bond/);
                else expect(build()).toContain(`\nbond: ${value}\n`);
            });
        });
    }
});

describe('conformance: bonds (BOND.md)', () => {
    const of = (c: string) => vectors.filter((x) => x.category === c);

    for (const v of of('bond_message')) {
        it(`${v.id}: ${v.description}`, () => {
            const expected = v.expected as { canonical: string; bond_id: string };
            const message = buildBondMessage(v.input as unknown as BondFields);
            expect(message).toBe(expected.canonical);
            expect(bondId(message)).toBe(expected.bond_id);
            expect(parseBondMessage(message)).toEqual(v.input);
        });
    }

    for (const v of of('bond_signature')) {
        it(`${v.id}: ${v.description}`, () => {
            const input = v.input as {
                now?: string;
                // A bond or case's `signed` is the text its signature covers, when that is not `message`.
                bonds?: { message: string; signed?: string; signature: string }[];
                cases?: { now: string; message: string; signed?: string; signature: string; reason: string }[];
            };
            for (const [i, b] of (input.bonds ?? []).entries()) {
                const r = verifyBondSignature({ message: b.message, signature: b.signature, now: new Date(input.now!) });
                expect(r).toMatchObject({
                    ok: true,
                    bond_id: (v.expected as { bond_ids: string[] }).bond_ids[i],
                });
            }
            for (const c of input.cases ?? []) {
                const r = verifyBondSignature({ message: c.message, signature: c.signature, now: new Date(c.now) });
                expect(r).toEqual({ ok: false, reason: c.reason });
            }
        });
    }

    for (const v of of('bond_nullifier')) {
        it(`${v.id}: ${v.description}`, () => {
            const input = v.input as { key: string; outpoint: string; audiences: string[] };
            const key = hexToBytes(input.key);
            expect(input.audiences.map((a) => bondNullifier(key, a, input.outpoint))).toEqual(
                (v.expected as { nullifiers: string[] }).nullifiers
            );
        });
    }

    for (const v of of('bond_floors')) {
        it(`${v.id}: ${v.description}`, () => {
            const cases = (v.input as { cases: { sats: number; age_blocks: number }[] }).cases;
            expect(cases.map((c) => bondFloors(c.sats, c.age_blocks))).toEqual(
                (v.expected as { floors: unknown[] }).floors
            );
        });
    }
});

describe('conformance: vector index loaded', () => {
    it('found at least 28 vectors across every category', () => {
        expect(vectors.length).toBeGreaterThanOrEqual(28);
        const categories = new Set(vectors.map((v) => v.category));
        expect(categories).toEqual(
            new Set([
                'canonical_message',
                'identities_format',
                'attestation_id',
                'score_v0',
                'reject',
                'bip322_signature',
                'bond_message',
                'bond_signature',
                'bond_nullifier',
                'bond_floors',
                'bond_extension',
                'canonical_form',
                'challenge_form',
                'value_form',
                'value_as_written',
                'network_prefix',
                'signature_scheme',
                'signed_text',
            ])
        );
    });
});
