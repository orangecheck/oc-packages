/**
 * A message that ends with an address ends with the address, so a client that
 * links it opens the page (scripts/address-ends.mjs, shared by cli, mcp and me-client).
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { expect, it } from 'vitest';

const SCANNER = pathToFileURL(resolve(__dirname, '../../../scripts/address-ends.mjs')).href;

it('ends every message that closes on an address with the address itself', async () => {
    const { addressesBeforeFullStop } = await import(SCANNER);
    expect(addressesBeforeFullStop(resolve(__dirname, '..'))).toEqual([]);
});
