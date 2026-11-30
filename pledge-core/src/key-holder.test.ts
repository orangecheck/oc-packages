// The optional key-holder check (SPEC §9.1 steps 4, 6, 7; §11 item 16), beyond the spec vectors.
import { join } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { computeAbandonmentId, computeOutcomeId, computePledgeId, pledgeCanonicalInputFromEnvelope } from './canonical.js';
import { verifyAbandonment } from './abandonment.js';
import { verifyOutcome } from './outcome.js';
import { verifyPledge, verifyPledgeAsOfSwornAt } from './pledge.js';
import { classifyState } from './state.js';
import {
    ENVELOPE_VERSION,
    type AbandonmentEnvelope,
    type KeyHolderVerdict,
    type OutcomeEnvelope,
    type PledgeEnvelope,
} from './types.js';

const SWEARER = 'bc1qcarol000000000000000000000000000000000';
const COUNTER = 'bc1qcounter0000000000000000000000000000000';
const AGENT = 'bc1qagent0000000000000000000000000000000000';

function pledge(opts: { agent?: boolean; deterministic?: boolean } = {}): PledgeEnvelope {
    const base = {
        swearer: { address: SWEARER, alg: 'bip322' as const },
        proposition: 'I will deliver the report.',
        resolution: opts.deterministic
            ? { mechanism: 'chain_state' as const, query: 'block(900000).exists' }
            : { mechanism: 'counterparty_signs' as const, query: `counterparty(${COUNTER}) signs outcome over pledge_id` },
        resolves_at: { time: '2026-06-01T00:00:00Z' } as PledgeEnvelope['resolves_at'],
        expires_at: '2026-06-15T00:00:00Z',
        bond: { attestation_id: '3'.repeat(64), min_sats: 0, min_days: 0 },
        counterparty: opts.deterministic ? null : COUNTER,
        dispute: { mechanism: null, params: null },
        remediation: 'breach_recorded' as const,
        sworn_at: '2026-04-20T09:00:00Z',
        nonce: 'fedcba9876543210fedcba9876543210',
    };
    const { swearer, ...rest } = base;
    const id = computePledgeId({ ...rest, swearer: swearer.address });
    const env: PledgeEnvelope = { v: ENVELOPE_VERSION, kind: 'pledge', id, ...base, sig: { alg: 'bip322', pubkey: opts.agent ? AGENT : SWEARER, value: 'AAAA' } };
    if (opts.agent) {
        env.via_delegation = 'd'.repeat(64);
        env.agent_address = AGENT;
    }
    return env;
}

function outcome(p: PledgeEnvelope, by: string): OutcomeEnvelope {
    const deterministic = by === 'deterministic';
    const canon = {
        pledge_id: p.id,
        outcome: 'broken' as const,
        resolved_at: '2026-06-03T11:00:00Z',
        resolved_by: by,
        evidence: deterministic
            ? { mechanism: 'chain_state' as const, result: 'false', witness: 'block 900000 absent' }
            : { mechanism: 'counterparty_signs' as const, result: 'broken', witness: 'counterparty_sig=broken' },
        dispute_window_ends_at: '2026-06-10T11:00:00Z',
    };
    return {
        v: ENVELOPE_VERSION,
        kind: 'pledge-outcome',
        id: computeOutcomeId(canon),
        ...canon,
        sig: deterministic ? null : { alg: 'bip322', pubkey: by, value: 'AAAA' },
    };
}

function abandonment(p: PledgeEnvelope): AbandonmentEnvelope {
    const canon = { pledge_id: p.id, abandoned_at: '2026-05-01T00:00:00Z', reason: 'cannot deliver' };
    return { v: ENVELOPE_VERSION, kind: 'pledge-abandonment', id: computeAbandonmentId(canon), ...canon, sig: { alg: 'bip322', pubkey: SWEARER, value: 'AAAA' } };
}

/** A judge that answers from `by` per address (accepting any other) and records every call. */
function judge(by: Record<string, KeyHolderVerdict | Error> = {}) {
    const calls: [string, object][] = [];
    const keyHolder = async (address: string, evidence: object): Promise<KeyHolderVerdict> => {
        calls.push([address, evidence]);
        const v = by[address] ?? { accept: true, reason: 'unbound' };
        if (v instanceof Error) throw v;
        return v;
    };
    return { calls, keyHolder };
}

const HELD: KeyHolderVerdict = { accept: false, reason: 'orangecheck_held' };
const UNREAD: KeyHolderVerdict = { accept: false, reason: 'unread' };
const skip = { skipSignatureVerification: true, skipDelegationVerification: true } as const;

describe('verifyPledge: the key holder (§9.1 step 4)', () => {
    it('says unchecked without a judge', async () => {
        expect(await verifyPledge({ envelope: pledge(), ...skip })).toMatchObject({ ok: true, keyHolder: { status: 'unchecked' } });
    });

    it('judges swearer.address with no evidence, and refuses with E_PLEDGE_KEY_HOLDER_REFUSED', async () => {
        const j = judge({ [SWEARER]: HELD });
        expect(await verifyPledge({ envelope: pledge(), ...skip, keyHolder: j.keyHolder })).toMatchObject({
            ok: false,
            code: 'E_PLEDGE_KEY_HOLDER_REFUSED',
        });
        expect(j.calls).toEqual([[SWEARER, {}]]);
    });

    it('judges agent_address on the §7.3 path, not the swearer, as of now and as of sworn_at', async () => {
        for (const verify of [verifyPledge, verifyPledgeAsOfSwornAt]) {
            const j = judge({ [AGENT]: { accept: true, reason: 'user_born', read: 'partial' } });
            expect(await verify({ envelope: pledge({ agent: true }), ...skip, keyHolder: j.keyHolder })).toMatchObject({
                ok: true,
                keyHolder: { status: 'accepted', reason: 'user_born', read: 'partial' },
            });
            expect(j.calls).toEqual([[AGENT, {}]]);
        }
    });

    it('takes unread and a judge that throws as unread, never refused', async () => {
        for (const v of [UNREAD, new Error('relays down')]) {
            const r = await verifyPledge({ envelope: pledge(), ...skip, keyHolder: judge({ [SWEARER]: v }).keyHolder });
            expect(r).toMatchObject({ ok: true, keyHolder: { status: 'unread' } });
        }
    });

    it('judges nothing for a pledge that fails an earlier step', async () => {
        const j = judge();
        const bad = { ...pledge(), proposition: 'changed' };
        expect(await verifyPledge({ envelope: bad, ...skip, keyHolder: j.keyHolder })).toMatchObject({ ok: false, code: 'E_PLEDGE_BAD_ID' });
        expect(j.calls).toEqual([]);
    });

    it('refuses a keyHolder that is not a function', async () => {
        await expect(verifyPledge({ envelope: pledge(), ...skip, keyHolder: 'yes' as never })).rejects.toThrow(TypeError);
    });
});

describe('verifyOutcome and verifyAbandonment: the key holder (§9.1 steps 6, 7)', () => {
    const p = pledge();
    const canon = pledgeCanonicalInputFromEnvelope(p);

    it("judges a signed outcome for resolved_by, refusing with E_OUTCOME_KEY_HOLDER_REFUSED", async () => {
        const j = judge({ [COUNTER]: HELD });
        const r = await verifyOutcome({ envelope: outcome(p, COUNTER), pledge: canon, skipSignatureVerification: true, keyHolder: j.keyHolder });
        expect(r).toMatchObject({ ok: false, code: 'E_OUTCOME_KEY_HOLDER_REFUSED' });
        expect(j.calls).toEqual([[COUNTER, {}]]);
        const ok = await verifyOutcome({ envelope: outcome(p, COUNTER), pledge: canon, skipSignatureVerification: true, keyHolder: judge({ [COUNTER]: UNREAD }).keyHolder });
        expect(ok).toMatchObject({ ok: true, keyHolder: { status: 'unread' } });
    });

    it('judges no unsigned deterministic outcome: there is no signature', async () => {
        const d = pledge({ deterministic: true });
        const j = judge();
        const r = await verifyOutcome({ envelope: outcome(d, 'deterministic'), pledge: pledgeCanonicalInputFromEnvelope(d), keyHolder: j.keyHolder });
        expect(r).toMatchObject({ ok: true, recomputeRequired: true, keyHolder: { status: 'unchecked' } });
        expect(j.calls).toEqual([]);
    });

    it('judges an abandonment for its signer, refusing with E_ABANDONMENT_KEY_HOLDER_REFUSED', async () => {
        const j = judge({ [SWEARER]: HELD });
        const r = await verifyAbandonment({ envelope: abandonment(p), pledge: canon, skipSignatureVerification: true, keyHolder: j.keyHolder });
        expect(r).toMatchObject({ ok: false, code: 'E_ABANDONMENT_KEY_HOLDER_REFUSED' });
        expect(j.calls).toEqual([[SWEARER, {}]]);
        expect(await verifyAbandonment({ envelope: abandonment(p), pledge: canon, skipSignatureVerification: true })).toMatchObject({
            ok: true,
            keyHolder: { status: 'unchecked' },
        });
    });

    it('refuses a keyHolder that is not a function', async () => {
        await expect(verifyOutcome({ envelope: outcome(p, COUNTER), pledge: canon, skipSignatureVerification: true, keyHolder: 1 as never })).rejects.toThrow(TypeError);
        await expect(verifyAbandonment({ envelope: abandonment(p), pledge: canon, skipSignatureVerification: true, keyHolder: 1 as never })).rejects.toThrow(TypeError);
    });
});

describe('classifyState with key-holder checks', () => {
    const p = pledge();
    const at = { pledge: p, outcome: null, abandonment: abandonment(p), now: '2026-05-02T00:00:00Z' };

    it('is unchecked when any check is unread, even for an abandoned pledge', () => {
        expect(classifyState({ ...at, keyHolders: [{ status: 'accepted', reason: 'unbound' }, { status: 'unread' }] })).toBe('unchecked');
    });

    it('classifies as before when every check is accepted or unchecked', () => {
        expect(classifyState({ ...at, keyHolders: [{ status: 'accepted', reason: 'unbound' }, { status: 'unchecked' }] })).toBe('broken');
        expect(classifyState({ ...at, keyHolders: [] })).toBe('broken');
        expect(classifyState(at)).toBe('broken');
    });
});

describe('the state type widens only when key-holder checks are passed', () => {
    const PROBE = join(__dirname, '__state_types_probe__.ts');
    const body = [
        `import { classifyState } from './state';`,
        `import type { ClassifyStateInput, JudgedPledgeState, KeyHolderCheck, PledgeState } from './types';`,
        `declare const input: ClassifyStateInput; declare const checks: KeyHolderCheck[]; declare const maybe: KeyHolderCheck[] | undefined;`,
        `const plain: PledgeState = classifyState(input);`,
        `const judged: JudgedPledgeState = classifyState({ ...input, keyHolders: checks });`,
        `// @ts-expect-error A judged state can be unchecked, which PledgeState does not name.`,
        `const narrow: PledgeState = classifyState({ ...input, keyHolders: checks });`,
        `// @ts-expect-error Checks that may be undefined fit neither overload.`,
        `classifyState({ ...input, keyHolders: maybe });`,
        `export const all = [plain, judged, narrow];`,
    ].join('\n');

    // A whole program compile: seconds of CPU, more on a loaded box.
    it('compiles with every expected error and no other', { timeout: 60_000 }, () => {
        const host = ts.createCompilerHost({});
        const read = host.readFile.bind(host);
        host.readFile = (f) => (f === PROBE ? body : read(f));
        const exists = host.fileExists.bind(host);
        host.fileExists = (f) => f === PROBE || exists(f);
        const program = ts.createProgram({
            rootNames: [PROBE],
            options: { strict: true, noEmit: true, skipLibCheck: true, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2020 },
            host,
        });
        const errors = ts.getPreEmitDiagnostics(program, program.getSourceFile(PROBE)).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '));
        expect(errors).toEqual([]);
    });
});
