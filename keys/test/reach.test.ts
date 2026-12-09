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

import { addressSigned, handoversReached } from '../src/judge';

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
        // Both of the true copy's signatures, then the forged copy's new_sig: its old_sig is the true copy's, checked already.
        expect(checks.n).toBe(3);
    });

    it('checks a copy whose old_sig alone differs on its own, and keeps it only if it verifies', () => {
        const forged = { envelope: { ...handover.envelope, old_sig: handover.envelope.new_sig } };
        checks.n = 0;
        expect(handoversReached(file.issuer.named, [{ envelope: handover.envelope }, forged])).toEqual([{ envelope: handover.envelope }]);
        // Both of the true copy's signatures, then the forged copy's old_sig, which fails first.
        expect(checks.n).toBe(3);
    });

    it('checks no signature of a hand-over out of a key the issuer never reaches', () => {
        checks.n = 0;
        expect(handoversReached('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', [{ envelope: handover.envelope }])).toEqual([]);
        expect(checks.n).toBe(0);
    });
});

describe('addressSigned', () => {
    const byId = (id: string) => file.vectors.find((v: { id: string }) => v.id === id);
    const ks04 = byId('ks04');
    const input = ks04.input ?? ks04.cases[0].input;
    const [binding, retire] = input.lookup.records;
    // A key the walk reaches by a hand-over: the records' issuer.
    const issuer = /^issuer: (\S+)$/m.exec(retire.envelope.record)![1]!;

    it("keeps a binding by the address's own key, and a retire only by an issuer the walk reaches", () => {
        expect(addressSigned(input.address, [issuer], [binding, retire])).toEqual([binding, retire]);
        expect(addressSigned(input.address, [], [binding, retire])).toEqual([binding]);
        expect(addressSigned(input.address, ['bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'], [retire])).toEqual([]);
    });

    it("keeps no copy of another address's record, nor one whose text its signatures do not cover", () => {
        const other = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
        const moved = { envelope: { ...binding.envelope, record: binding.envelope.record.replace(input.address, other) } };
        expect(addressSigned(other, [issuer], [moved])).toEqual([]);
        expect(addressSigned(other, [issuer], [binding])).toEqual([]);
        checks.n = 0;
        expect(addressSigned(input.address, [issuer], [{ envelope: 'not a record' }, { envelope: { record: 'not canonical' } }])).toEqual([]);
        expect(checks.n).toBe(0);
    });

    it('checks one signature of copies of one record once, however many copies carry it, and keeps every copy', () => {
        const copies = ['a', 'b', 'c'].map((ots) => ({ envelope: { ...binding.envelope, ots } }));
        checks.n = 0;
        expect(addressSigned(input.address, [issuer], copies)).toEqual(copies);
        expect(checks.n).toBe(1);
    });
});
