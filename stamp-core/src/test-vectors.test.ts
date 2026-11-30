// Verify every committed test vector in oc-stamp-protocol/test-vectors/.
//
// Each vector is a fixed canonical-message input plus the declared envelope.
// A conformant implementation must:
//   1. Reconstruct the canonical_message byte-identical from inputs.
//   2. Compute sha256(canonical_message) and match expected.id.
//   3. Produce an envelope that verifies under the minimal path
//      (skipSignatureVerification=true; most vectors' sig.value is a placeholder).
//   4. For vectors with a signature_check (v10-v14), give the verdict it names
//      under the real BIP-322 verifier.
//   5. For vectors with a key_holder_check (v17-v22), give the outcome its
//      verdict names (SPEC §8.1 step 8), judging the signer with its evidence.

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifySignature } from '@orangecheck/bip322';
import { describe, expect, it } from 'vitest';

import { canonicalEnvelopeBytes, canonicalizeEnvelope, canonicalMessage, computeEnvelopeId } from './canonical.js';
import { parseStamp } from './parse.js';
import { checkStake, type ResolvedAttestation } from './stake.js';
import { verify } from './stamp.js';
import type { KeyHolderEvidence, KeyHolderVerdict, StampEnvelope } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Resolution paths in priority order:
 *   1. OC_STAMP_VECTORS_DIR env (CI conformance job).
 *   2. Sibling-clone of oc-stamp-protocol (monorepo-shaped local dev).
 *   3. null — graceful skip; the describe-block below emits an it.skip().
 */
function locateVectorsDir(): string | null {
    if (process.env.OC_STAMP_VECTORS_DIR && existsSync(process.env.OC_STAMP_VECTORS_DIR)) {
        return process.env.OC_STAMP_VECTORS_DIR;
    }
    const sibling = resolve(__dirname, '..', '..', '..', 'oc-stamp-protocol', 'test-vectors');
    if (existsSync(sibling)) return sibling;
    return null;
}

const VECTORS_DIR = locateVectorsDir();

interface Vector {
    description: string;
    inputs: {
        address: string;
        content_hash: string;
        content_length: number;
        content_mime: string;
        signed_at: string;
        content_ref: string | null;
        stake: unknown;
        ots: unknown;
        expected_sig_value: string;
    };
    expected: {
        canonical_message: string;
        canonical_message_bytes_len: number;
        id: string;
        envelope: StampEnvelope;
    };
    // v06–v08 (errata 1.0.3): SPEC §8.1 step 7 against an attestation resolved now.
    stake_check?: {
        resolved_attestation: ResolvedAttestation | null;
        policy: { min_sats: number; min_days: number };
        expected: { outcome: 'ACCEPT' } | { outcome: 'REJECT'; error_code: 'E_STAKE_UNMET' };
    };
    // v10-v14: a real signature from a disclosed burn key, and its expected verdict.
    signature_check?: {
        address_type: 'p2pkh' | 'p2sh_p2wpkh' | 'p2wpkh' | 'p2tr';
        format: 'bip137' | 'bip322-simple';
        signed_message: string;
        expected: { outcome: 'ACCEPT' } | { outcome: 'REJECT'; error_code: 'E_BAD_SIG' };
    };
    // v17-v22: the verdict OC Attest KEY-HOLDER.md §8 gives the signer, and what verify() makes of it.
    key_holder_check?: {
        address: string;
        evidence: KeyHolderEvidence;
        verdict: KeyHolderVerdict;
        expected: { outcome: 'ACCEPT' } | { outcome: 'UNCHECKED' } | { outcome: 'REJECT'; error_code: 'E_KEY_HOLDER_REFUSED' };
    };
}

/** The real BIP-322 verifier, never a stub that answers true. */
const realBip322 = async (msg: string, sig: string, address: string): Promise<boolean> =>
    verifySignature(address, msg, sig);

async function loadVectors(): Promise<{ name: string; data: Vector }[]> {
    if (VECTORS_DIR === null) return [];
    try {
        const files = await readdir(VECTORS_DIR);
        const out: { name: string; data: Vector }[] = [];
        for (const name of files) {
            if (!name.endsWith('.json')) continue;
            const text = await readFile(join(VECTORS_DIR, name), 'utf8');
            out.push({ name, data: JSON.parse(text) as Vector });
        }
        return out.sort((a, b) => a.name.localeCompare(b.name));
    } catch {
        return [];
    }
}

const vectors = await loadVectors();

describe('oc-stamp-protocol test vectors', () => {
    if (vectors.length === 0) {
        it.skip('(no test-vectors directory found — skipping cross-implementation checks)', () => {
            /* intentionally empty */
        });
        return;
    }

    for (const { name, data } of vectors) {
        it(`${name} — canonical message reconstructs byte-identical`, () => {
            const msg = canonicalMessage({
                address: data.inputs.address,
                content_hash: data.inputs.content_hash,
                content_length: data.inputs.content_length,
                content_mime: data.inputs.content_mime,
                signed_at: data.inputs.signed_at,
            });
            expect(msg).toBe(data.expected.canonical_message);
            expect(new TextEncoder().encode(msg).byteLength).toBe(
                data.expected.canonical_message_bytes_len
            );
        });

        it(`${name} — id equals sha256(canonical_message)`, () => {
            const id = computeEnvelopeId({
                address: data.inputs.address,
                content_hash: data.inputs.content_hash,
                content_length: data.inputs.content_length,
                content_mime: data.inputs.content_mime,
                signed_at: data.inputs.signed_at,
            });
            expect(id).toBe(data.expected.id);
            expect(id).toBe(data.expected.envelope.id);
        });

        it(`${name} — §5 bytes: sorted, compact JSON then one LF, and not what the id hashes`, () => {
            const env = data.expected.envelope;
            // An independent §5 serializer: keys sorted at every level, no whitespace.
            const sorted = (v: unknown): unknown =>
                Array.isArray(v)
                    ? v.map(sorted)
                    : v && typeof v === 'object'
                      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]))
                      : v;
            const bytes = canonicalEnvelopeBytes(env);
            expect(new TextDecoder().decode(bytes)).toBe(JSON.stringify(sorted(env)) + '\n');
            expect(bytes[bytes.length - 1]).toBe(0x0a);
            expect(canonicalizeEnvelope(env)).toBe(JSON.stringify(sorted(env)));
            expect(data.expected.canonical_message.endsWith('\n')).toBe(false);
        });

        it(`${name} — parseStamp() takes the declared envelope as is`, () => {
            expect(parseStamp(JSON.stringify(data.expected.envelope))).toEqual(data.expected.envelope);
        });

        it(`${name} — declared envelope passes verify() with skipSignatureVerification`, async () => {
            const r = await verify({
                envelope: data.expected.envelope,
                skipSignatureVerification: true,
            });
            expect(r.ok).toBe(true);
        });

        if (data.stake_check) {
            const sc = data.stake_check;
            it(`${name} — stake check ${sc.expected.outcome === 'ACCEPT' ? 'accepts' : 'rejects'}`, () => {
                const r = checkStake(data.expected.envelope, sc.resolved_attestation, {
                    minSats: sc.policy.min_sats,
                    minDays: sc.policy.min_days,
                });
                if (sc.expected.outcome === 'ACCEPT') expect(r).toEqual({ ok: true });
                else expect(r).toMatchObject({ ok: false, code: sc.expected.error_code });
            });
        }

        if (data.signature_check) {
            const sc = data.signature_check;
            it(`${name} — the real BIP-322 verifier ${sc.expected.outcome === 'ACCEPT' ? 'accepts' : 'refuses'} the ${sc.address_type} signature`, async () => {
                expect(sc.signed_message).toBe(data.expected.envelope.id);
                const r = await verify({ envelope: data.expected.envelope, verifyBip322: realBip322 });
                if (sc.expected.outcome === 'ACCEPT') expect(r.ok).toBe(true);
                else expect(r).toMatchObject({ ok: false, code: sc.expected.error_code });
            });
        }

        if (data.key_holder_check) {
            const kc = data.key_holder_check;
            it(`${name} — the signer's key holder gives ${kc.expected.outcome}`, async () => {
                const calls: [string, KeyHolderEvidence][] = [];
                const keyHolder = async (address: string, evidence: KeyHolderEvidence) => (calls.push([address, evidence]), kc.verdict);
                const r = await verify({
                    envelope: data.expected.envelope,
                    ...(data.signature_check ? { verifyBip322: realBip322 } : { skipSignatureVerification: true }),
                    keyHolder,
                });
                expect(calls).toEqual([[kc.address, kc.evidence]]);
                expect(kc.address).toBe(data.expected.envelope.signer.address);
                if (kc.expected.outcome === 'REJECT') expect(r).toMatchObject({ ok: false, code: kc.expected.error_code });
                else if (kc.expected.outcome === 'UNCHECKED') expect(r).toMatchObject({ ok: true, keyHolder: { status: 'unread' } });
                else expect(r).toMatchObject({ ok: true, keyHolder: { status: 'accepted', reason: (kc.verdict as { reason: string }).reason } });
            });
        }

        it(`${name} — ${data.description}`, () => {
            // Sanity: expected sig value lines up with input.
            expect(data.expected.envelope.sig.value).toBe(data.inputs.expected_sig_value);
        });
    }

    it('key-holder vectors cover a refusal, an acceptance and an unread signer, each with no evidence', () => {
        const checks = vectors.flatMap(({ data }) => (data.key_holder_check ? [data.key_holder_check] : []));
        expect(new Set(checks.map((c) => c.expected.outcome))).toEqual(new Set(['ACCEPT', 'REJECT', 'UNCHECKED']));
        expect(checks.every((c) => JSON.stringify(c.evidence) === '{}')).toBe(true);
    });

    it('signed vectors cover every address type, and one tampered signature is refused', () => {
        const checks = vectors.flatMap(({ data }) => (data.signature_check ? [data.signature_check] : []));
        const accepted = checks.filter((c) => c.expected.outcome === 'ACCEPT').map((c) => c.address_type);
        expect(new Set(accepted)).toEqual(new Set(['p2pkh', 'p2sh_p2wpkh', 'p2wpkh', 'p2tr']));
        expect(checks.some((c) => c.expected.outcome === 'REJECT')).toBe(true);
    });
});
