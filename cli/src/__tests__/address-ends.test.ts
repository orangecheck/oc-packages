/**
 * A message that ends with an address ends with the address, so a client that
 * links it opens the page (scripts/address-ends.mjs, shared by cli, mcp and me-client).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

const SCANNER = pathToFileURL(resolve(__dirname, '../../../scripts/address-ends.mjs')).href;

describe('a message that ends with an address', () => {
    it('ends with the address itself, in every cli source file', async () => {
        const { addressesBeforeFullStop } = await import(SCANNER);
        expect(addressesBeforeFullStop(resolve(__dirname, '..'))).toEqual([]);
    });

    it('is found by the scanner when a full stop follows the address', async () => {
        const { addressesBeforeFullStop } = await import(SCANNER);
        const dir = mkdtempSync(join(tmpdir(), 'oc-address-ends-'));
        try {
            mkdirSync(join(dir, '__tests__'));
            writeFileSync(
                join(dir, 'bad.ts'),
                [
                    "const a = 'Copy it from https://ochk.app/me/projects.';",
                    'const b = `next: submit it at https://ochk.app/me/projects.\\n`;',
                    'const c = `not switched on at ${issuer}.`;',
                    "const d = 'A page, e.g. orangecheck://docs/me/quickstart.';",
                    'const e = `Start at ${DOCS_URL}/me/quickstart.`;',
                ].join('\n')
            );
            writeFileSync(
                join(dir, 'good.ts'),
                [
                    "const a = 'Copy it from https://ochk.app/me/projects';",
                    'const b = `There is no docs page at ${url}. Search finds one.`;',
                    "const c = 'Signed in.';",
                    "import x from './client.js';",
                    "const e = 'It can be an hour old (https://ochk.io/docs/me/api).';",
                    'const d = `${count} accounts.`;',
                    'const f = `Not signed in to ${new URL(issuer).host}.`;',
                ].join('\n')
            );
            writeFileSync(join(dir, '__tests__', 'skipped.ts'), "const a = 'at https://x.example.';");
            const found: string[] = addressesBeforeFullStop(dir);
            expect(found.map((f) => f.split(':').slice(0, 2).join(':'))).toEqual([
                'bad.ts:1',
                'bad.ts:2',
                'bad.ts:3',
                'bad.ts:4',
                'bad.ts:5',
            ]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
