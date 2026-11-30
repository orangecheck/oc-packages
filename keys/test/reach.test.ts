import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

// Every signature check the walk makes, counted through the real verifier.
const checks = vi.hoisted(() => ({ n: 0 }));
vi.mock('@orangecheck/bip322', async (importOriginal) => {
    const real = await importOriginal<typeof import('@orangecheck/bip322')>();
    return {
        ...real,
        verifySignature: (...a: Parameters<typeof real.verifySignature>) => (checks.n++, real.verifySignature(...a)),
    };
});

import { handoversReached } from '../src/judge';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const file: any = JSON.parse(readFileSync(join(__dirname, '..', 'test-vectors', 'keys-v1.json'), 'utf8'));

describe('handoversReached', () => {
    const [handover] = file.issuer.lookup.records;

    it('checks the two signatures of one record once, however many copies carry it, and keeps every copy', () => {
        const copies = ['a', 'b', 'c'].map((ots) => ({ envelope: { ...handover.envelope, ots } }));
        checks.n = 0;
        expect(handoversReached(file.issuer.named, copies)).toEqual(copies);
        expect(checks.n).toBe(2);
    });

    it('checks a copy whose signature differs on its own, and keeps it only if both verify', () => {
        const forged = { envelope: { ...handover.envelope, new_sig: handover.envelope.old_sig } };
        checks.n = 0;
        expect(handoversReached(file.issuer.named, [{ envelope: handover.envelope }, forged])).toEqual([{ envelope: handover.envelope }]);
        expect(checks.n).toBe(4);
    });

    it('checks no signature of a hand-over out of a key the issuer never reaches', () => {
        checks.n = 0;
        expect(handoversReached('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', [{ envelope: handover.envelope }])).toEqual([]);
        expect(checks.n).toBe(0);
    });
});
