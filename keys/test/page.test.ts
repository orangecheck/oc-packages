import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    SIGN_PASSED_REASONS,
    SIGN_PURPOSES,
    SIGN_REFUSALS,
    SIGN_STEPS,
    mayAsk,
    readSignAnswer,
    readSignRequest,
    signRequest,
} from '../src/page';

const ADDRESS = 'bc1q2t7hhwrqwv8s2yqqlfstrljy3eg7j9sy6lkwdx';
const DID = 'did:oc:0123456789abcdef0123456789abcdef';
const TICKET = 'AbCd_-0123456789xyz';
const TEXT = 'orangecheck-auth\naddress: x\n';
const ARGS = { ticket: TICKET, expect: { did_oc: DID, address: ADDRESS }, purpose: 'reproof' as const, text: TEXT };
const SIG = 'AkcwRAIgQ2Zm+/0=';

const JUNK: unknown[] = [undefined, null, 0, 'sign', [], [ARGS], () => ARGS, new Date(0)];

describe('who may ask for what', () => {
    it('lets ochk.app ask for a re-proof or a wallet link or unlink only, and a signer for a bind or a revocation only', () => {
        const table = (['parent', 'signer', 'other', 'constructor', '__proto__'] as const).map((o) =>
            SIGN_PURPOSES.map((p) => mayAsk(o as never, p))
        );
        expect(SIGN_PURPOSES).toEqual(['reproof', 'device_bind', 'device_revoke', 'wallet_link', 'wallet_unlink']);
        expect(table).toEqual([
            [true, false, false, true, true],
            [false, true, true, false, false],
            [false, false, false, false, false],
            [false, false, false, false, false],
            [false, false, false, false, false],
        ]);
        for (const p of ['login', '', undefined, 'REPROOF']) expect(mayAsk('parent', p)).toBe(false);
    });

    it('names the words of the note, the window’s own apart from those it passes on', () => {
        expect(SIGN_REFUSALS.filter((w) => (SIGN_PASSED_REASONS as readonly string[]).includes(w))).toEqual([]);
        expect([SIGN_REFUSALS.length, SIGN_PASSED_REASONS.length, SIGN_STEPS]).toEqual([9, 8, ['ready', 'unlock', 'signing']]);
        expect(SIGN_REFUSALS).toContain('uv_required');
    });
});

describe('the request', () => {
    it('is built once, and read back field for field by the window', () => {
        const req = signRequest('r1', ARGS);
        expect(req).toEqual({ id: 'r1', op: 'sign', ...ARGS });
        expect(readSignRequest(JSON.parse(JSON.stringify(req)))).toEqual(req);
        expect(readSignRequest({ ...req, extra: 1, expect: { ...req.expect, more: 2 } })).toEqual(req);
    });

    it("refuses a field it cannot carry with a TypeError: the caller's mistake", () => {
        const bad: [string, unknown][] = [
            ['', ARGS],
            ['a b', ARGS],
            ['x'.repeat(65), ARGS],
            ['r1', { ...ARGS, ticket: 'short' }],
            ['r1', { ...ARGS, ticket: 'has space in it ok' }],
            ['r1', { ...ARGS, expect: { did_oc: DID } }],
            ['r1', { ...ARGS, expect: { did_oc: DID, address: '' } }],
            ['r1', { ...ARGS, purpose: 'login' }],
            ['r1', { ...ARGS, text: '' }],
            ['r1', { ...ARGS, text: 'x'.repeat(2049) }],
            ['r1', undefined],
        ];
        for (const [id, a] of bad) expect(() => signRequest(id, a as never)).toThrow(TypeError);
    });

    it('is read as null when it is not one the page could build, and never throws', () => {
        const good = signRequest('r1', ARGS);
        const bad: unknown[] = [
            ...JUNK,
            { ...good, op: 'takeover' },
            { ...good, id: 7 },
            { ...good, ticket: 'short' },
            { ...good, expect: null },
            { ...good, expect: { did_oc: DID, address: 'two words' } },
            { ...good, purpose: 'login' },
            { ...good, text: 42 },
            { ...good, text: '' },
        ];
        for (const v of bad) expect(readSignRequest(v)).toBeNull();
    });
});

describe('the answer', () => {
    const E = { id: 'r1', address: ADDRESS };

    it('reads each step, the signature by the address expected, and a refusal word', () => {
        expect(SIGN_STEPS.map((s) => readSignAnswer({ id: 'r1', progress: s }, E))).toEqual(SIGN_STEPS.map((step) => ({ step })));
        expect(readSignAnswer({ id: 'r1', ok: true, address: ADDRESS, signature: SIG }, E)).toEqual({
            ok: true,
            address: ADDRESS,
            signature: SIG,
        });
        for (const reason of [...SIGN_REFUSALS, ...SIGN_PASSED_REASONS, 'unknown_op', 'failed']) {
            expect(readSignAnswer({ id: 'r1', ok: false, reason }, E)).toEqual({ ok: false, reason });
        }
    });

    it('answers wrong_account for a signature by another address', () => {
        expect(readSignAnswer({ id: 'r1', ok: true, address: 'bc1qother', signature: SIG }, E)).toEqual({
            ok: false,
            reason: 'wrong_account',
        });
    });

    it('is null for another request, and for anything it cannot read, and never throws', () => {
        const bad: unknown[] = [
            ...JUNK,
            { id: 'r2', progress: 'ready' },
            { id: 'r2', ok: true, address: ADDRESS, signature: SIG },
            { id: 'r1', progress: 'done' },
            { id: 'r1', progress: 'ready', ok: true, address: ADDRESS, signature: SIG },
            { id: 'r1', ok: true, address: ADDRESS },
            { id: 'r1', ok: true, address: ADDRESS, signature: 'not base64!' },
            { id: 'r1', ok: true, address: ADDRESS, signature: '' },
            { id: 'r1', ok: true, signature: SIG },
            { id: 'r1', ok: 'true', address: ADDRESS, signature: SIG },
            { id: 'r1', ok: false, reason: 'Not A Word' },
            { id: 'r1', ok: false },
            { id: 'r1' },
        ];
        for (const v of bad) expect(readSignAnswer(v, E)).toBeNull();
    });
});

describe('the entry', () => {
    it('imports nothing at run time, so a page loads it without the curve code', () => {
        const src = readFileSync(join(__dirname, '..', 'src', 'page.ts'), 'utf8');
        expect(src.match(/^\s*(import|export)\b(?!\s+type\b)[^;]*\bfrom\s/gm) ?? []).toEqual([]);
        expect(src).not.toMatch(/\brequire\(|\bimport\(/);
    });
});
