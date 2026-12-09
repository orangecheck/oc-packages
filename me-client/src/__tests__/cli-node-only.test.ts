// @vitest-environment node
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(readFileSync(join(SRC, '..', 'package.json'), 'utf8')) as {
    exports: Record<string, unknown>;
};

/** Every file an entry reaches through relative imports, and every bare module it names. */
function reach(entry: string): { files: Set<string>; modules: Set<string> } {
    const files = new Set<string>();
    const modules = new Set<string>();
    const walk = (file: string) => {
        if (files.has(file)) return;
        files.add(file);
        const text = readFileSync(file, 'utf8');
        for (const m of text.matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
            const spec = (m[1] ?? m[2])!;
            if (!spec.startsWith('.')) {
                modules.add(spec);
                continue;
            }
            const base = resolve(dirname(file), spec);
            const hit = ['.ts', '.tsx', '/index.ts'].map((x) => base + x).find((p) => {
                try {
                    readFileSync(p);
                    return true;
                } catch {
                    return false;
                }
            });
            if (hit) walk(hit);
        }
    };
    walk(join(SRC, entry));
    return { files, modules };
}

describe('the cli subpath stays out of every other entry', () => {
    const others = ['index.ts', 'server.ts', 'popup.ts', 'integrator.ts', 'connect-consent.ts', 'button.ts', 'button-auto.ts', 'react.tsx'];

    it.each(others)('%s reaches neither cli.ts nor any node: module', (entry) => {
        const { files, modules } = reach(entry);
        expect([...files].some((f) => f.endsWith(`${'/'}cli.ts`))).toBe(false);
        expect([...modules].filter((m) => m.startsWith('node:'))).toEqual([]);
    });

    it('shares only cli-scopes.ts with the main entry, a file that imports nothing', () => {
        expect([...reach('index.ts').files].some((f) => f.endsWith('/cli-scopes.ts'))).toBe(true);
        const scopes = reach('cli-scopes.ts');
        expect(scopes.files.size).toBe(1);
        expect([...scopes.modules]).toEqual([]);
    });

    it('is its own export, built from cli.ts', () => {
        expect(PKG.exports['./cli']).toEqual({
            types: './dist/cli.d.ts',
            import: './dist/cli.mjs',
            require: './dist/cli.js',
        });
        expect(readFileSync(join(SRC, '..', 'tsup.config.ts'), 'utf8')).toContain("cli: 'src/cli.ts'");
        expect(reach('cli.ts').modules).toContain('node:http');
    });
});
