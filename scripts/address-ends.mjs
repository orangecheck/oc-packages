// A message that ends with an address ends with the address: a terminal, console or
// AI client that links it takes a full stop right after it as part of it. This finds
// string and template literals in a package's src that close on an address and a full
// stop, so each package's own test can hold its messages to it.

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// One in brackets ends at its closing bracket, so a full stop after that is the sentence's.
const ADDRESS = /(?:https?|orangecheck):\/\/[^\s'"`()]+$/;
// An interpolation that holds an address, by the name the code gives it, with any path after
// it; a bare host is not one.
const ADDRESS_VALUE = /\$\{(?![^}]*\.host\})[^}]*(?:url|origin|offsite|issuer)[^}]*\}(?:\/[^\s'"`()]*)?$/i;
// A full stop, any escaped line breaks, then the quote that closes the literal.
const FULL_STOP_THEN_CLOSE = /\.((?:\\n)*)(['"`])/g;

function walk(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const abs = join(dir, e.name);
        if (e.isDirectory()) return e.name === '__tests__' ? [] : walk(abs);
        return /\.(ts|tsx|mjs|js)$/.test(e.name) && !/\.test\./.test(e.name) ? [abs] : [];
    });
}

/** `file:line: text` for each literal under `srcDir` that closes on an address and a full stop. */
export function addressesBeforeFullStop(srcDir) {
    const found = [];
    for (const file of walk(srcDir)) {
        const lines = readFileSync(file, 'utf8').split('\n');
        lines.forEach((line, i) => {
            for (const m of line.matchAll(FULL_STOP_THEN_CLOSE)) {
                const before = line.slice(0, m.index);
                if (ADDRESS.test(before) || ADDRESS_VALUE.test(before)) {
                    found.push(`${relative(srcDir, file)}:${i + 1}: ${line.trim()}`);
                }
            }
        });
    }
    return found;
}
