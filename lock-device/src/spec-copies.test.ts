// lock-device's test-vectors/ are copies of oc-lock-protocol's test-vectors/device-binding/: each must match byte for byte.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const __dirname = dirname(fileURLToPath(import.meta.url));
const COPIES = resolve(__dirname, '..', 'test-vectors');

/** OC_LOCK_VECTORS_DIR (CI), else a sibling clone of oc-lock-protocol, else skip. */
function specDir(): string | null {
    const env = process.env.OC_LOCK_VECTORS_DIR;
    if (env && existsSync(join(env, 'device-binding'))) return join(env, 'device-binding');
    const sibling = resolve(__dirname, '..', '..', '..', 'oc-lock-protocol', 'test-vectors', 'device-binding');
    return existsSync(sibling) ? sibling : null;
}
const SPEC = specDir();
// In CI the spec is checked out (OC_LOCK_VECTORS_DIR); a missing set must fail, not skip.
if (!SPEC && process.env.CI) throw new Error('oc-lock-protocol test vectors not found: set OC_LOCK_VECTORS_DIR');

const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const jsonIn = (dir: string) => readdirSync(dir).filter((n) => n.endsWith('.json')).sort();

describe.skipIf(!SPEC)("test-vectors/ is the spec's device-binding/, byte for byte", () => {
    it('holds every device-binding vector the spec has, and no other', () => {
        expect(jsonIn(COPIES)).toEqual(jsonIn(SPEC as string));
    });

    for (const name of jsonIn(COPIES)) {
        it(name, () => {
            expect(sha256(join(COPIES, name))).toBe(sha256(join(SPEC as string, name)));
        });
    }
});
