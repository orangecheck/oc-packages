// Each verb's core, and the Attest SDK, types the key-holder judge it takes
// structurally, so it needs none of this package. This compiles keys' judge against each of those
// types, so a change on either side that breaks the fit fails here.
import { join } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const PROBE = join(__dirname, '__core_types_probe__.ts');

/** Each core's file that types the judge, with no imports of its own. */
const CORES: Record<string, string> = {
    'stamp-core': 'stamp-core/src/key-holder',
    'agent-core': 'agent-core/src/key-holder',
    'lock-device': 'lock-device/src/key-holder',
    'lock-core': 'lock-core/src/key-holder',
    'vote-core': 'vote-core/src/key-holder',
    'pledge-core': 'pledge-core/src/key-holder',
    'chat-core': 'chat-core/src/key-holder',
    sdk: 'sdk/src/key-holder',
};

/** The diagnostics the compiler gives the probe, which assigns keys' judge to each core's type. */
function compile(body: string): string[] {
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
    return ts
        .getPreEmitDiagnostics(program, program.getSourceFile(PROBE))
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '));
}

const probe = (judge: string) =>
    [
        `import { keyHolderJudge } from '../src/judge';`,
        `import { ruledJudge } from '../src/rule';`,
        ...Object.entries(CORES).map(([name, file], i) => `import type { KeyHolderJudge as J${i} } from '${join(ROOT, file)}'; // ${name}`),
        `const { judge } = keyHolderJudge({ issuer: '', read: async () => ({ complete: false, records: [] }), blockHash: () => undefined });`,
        `const j = ${judge};`,
        ...Object.keys(CORES).map((_, i) => `export const fits${i}: J${i} = j;`),
    ].join('\n');

// Each compiles a whole program: seconds of CPU, more on a loaded box.
describe("keys' judge fits each core's structural type", { timeout: 60_000 }, () => {
    it('compiles with no error', () => {
        expect(compile(probe('judge'))).toEqual([]);
    });

    it('compiles the judge keys/rule gives, wrapping it, with no error', () => {
        expect(compile(probe(`ruledJudge('enforce', judge, { budgetMs: 3000, surface: 'probe' })!`))).toEqual([]);
    });

    it('fails to compile a judge that does not fit, so the check has teeth', () => {
        const errors = compile(probe(`async (address: string, evidence: { anchoredAt: string }) => judge(address, {})`));
        expect(errors).toHaveLength(Object.keys(CORES).length);
    });

    it("fails to compile a judgeMany that does not fit, in each core that batches through it", () => {
        const errors = compile(probe(`Object.assign(async (address: string) => judge(address), { judgeMany: async (s: readonly { address: number }[]) => [] })`));
        // agent-core, vote-core and chat-core judge many signatures in one verification; the others type no judgeMany.
        expect(errors).toHaveLength(3);
    });
});
