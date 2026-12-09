// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';

import { describe, expect, it } from 'vitest';

import * as cli from '../cli';
import * as root from '../index';

const WORDS = {
    'projects:read': 'read your projects and their recent events',
    'projects:write': 'create test projects and change them',
    'account:read': 'read your balance and your notifications',
};
const dist = (name: string) => new URL(`../../dist/${name}`, import.meta.url);

/** Every module a built file names that Node itself provides. */
function nodeModulesIn(name: string): string[] {
    const text = readFileSync(dist(name), 'utf8');
    const specs = [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g)].map((m) => m[1]!);
    return specs.filter((s) => s.startsWith('node:') || builtinModules.includes(s));
}

describe('the command line scope words', () => {
    it('are one set, exported from the main entry and the cli subpath alike', () => {
        expect(root.CLI_SCOPE_WORDS).toBe(cli.CLI_SCOPE_WORDS);
        expect(root.CLI_SCOPES).toBe(cli.CLI_SCOPES);
        expect(root.cliScopeWords).toBe(cli.cliScopeWords);
        expect(root.CLI_SCOPE_WORDS).toEqual(WORDS);
    });

    it('load from the main build, which names no Node module', async () => {
        expect(existsSync(dist('index.mjs')), 'dist/index.mjs is missing: run yarn build first').toBe(true);
        const built = (await import(dist('index.mjs').href)) as typeof root;
        expect(built.CLI_SCOPE_WORDS).toEqual(WORDS);
        expect(Object.isFrozen(built.CLI_SCOPE_WORDS)).toBe(true);
        expect(built.CLI_SCOPES).toEqual(['projects:read', 'projects:write', 'account:read']);
        expect(built.cliScopeWords(['projects:read', 'account:read'])).toBe(
            'read your projects and their recent events, read your balance and your notifications'
        );
        expect(nodeModulesIn('index.mjs')).toEqual([]);
        expect(nodeModulesIn('index.js')).toEqual([]);
        expect(nodeModulesIn('cli.mjs')).toContain('http');
    });
});
