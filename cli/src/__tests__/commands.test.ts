/**
 * CLI command tests. Each subcommand is exercised end-to-end against a
 * mocked @orangecheck/sdk. We spy on process.exit so runCommand() doesn't
 * actually terminate the vitest runner; stdout/stderr are captured so we
 * can assert on the rendered output shape.
 *
 * What this covers:
 *   - check / verify / discover / challenge happy paths
 *   - --json flag uses the machine-readable shape
 *   - exit codes are correct (0 pass, 2 deny, 1 error) per the documented contract
 *   - bad-input guards (missing required flags) produce exit 1 and a stderr message
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@orangecheck/sdk', () => ({
    check: vi.fn(),
    verify: vi.fn(),
    issueChallenge: vi.fn(),
    verifyChallenge: vi.fn(),
    discoverAttestations: vi.fn(),
    getAttestationsForAddress: vi.fn(),
    getAttestationsForIdentity: vi.fn(),
}));

import * as sdk from '@orangecheck/sdk';

import { runCheck } from '../commands/check';
import { runChallengeIssue } from '../commands/challenge';
import { runDiscover } from '../commands/discover';
import { runMeInit, runMeTestFire } from '../commands/me';
import { runVerify } from '../commands/verify';

class ExitCalled extends Error {
    constructor(public code: number) {
        super(`process.exit(${code})`);
    }
}

let stdout: string;
let stderr: string;
let exitSpy: ReturnType<typeof vi.spyOn>;
let stdoutSpy: ReturnType<typeof vi.spyOn>;
let stderrSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    stdout = '';
    stderr = '';
    // Tell util.readStdin() there's no piped input so verify/challenge don't
    // hang waiting on stdin during the "no-args" error-path tests.
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
    // Replace process.exit with a throw so tests can catch + assert.
    exitSpy = vi.spyOn(process, 'exit').mockImplementation((code?: string | number | null) => {
        throw new ExitCalled(Number(code ?? 0));
    }) as never;
    stdoutSpy = vi
        .spyOn(process.stdout, 'write')
        .mockImplementation((chunk: unknown) => {
            stdout += String(chunk);
            return true;
        }) as never;
    stderrSpy = vi
        .spyOn(process.stderr, 'write')
        .mockImplementation((chunk: unknown) => {
            stderr += String(chunk);
            return true;
        }) as never;
});

afterEach(() => {
    exitSpy.mockRestore();
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
    vi.mocked(sdk.check).mockReset();
    vi.mocked(sdk.verify).mockReset();
    vi.mocked(sdk.issueChallenge).mockReset();
    vi.mocked(sdk.discoverAttestations).mockReset();
    vi.mocked(sdk.getAttestationsForAddress).mockReset();
});

async function expectExit(fn: () => Promise<void>): Promise<number> {
    try {
        await fn();
    } catch (e) {
        if (e instanceof ExitCalled) return e.code;
        throw e;
    }
    throw new Error('expected process.exit to be called, but runner returned normally');
}

describe('oc check', () => {
    it('exits 0 on a passing check and renders sats/days/score', async () => {
        vi.mocked(sdk.check).mockResolvedValue({
            ok: true,
            sats: 100_000,
            days: 30,
            score: 23.03,
            attestation_id: 'a'.repeat(64),
        } as never);
        const code = await expectExit(() => runCheck({ addr: 'bc1qtest' }));
        expect(code).toBe(0);
        expect(stdout).toMatch(/✓\s+pass/);
        expect(stdout).toMatch(/sats:\s+100,000/);
        expect(stdout).toMatch(/days:\s+30/);
    });

    it('exits 2 on a failing check (deny, not error)', async () => {
        vi.mocked(sdk.check).mockResolvedValue({
            ok: false,
            sats: 0,
            days: 0,
            score: 0,
            reasons: ['not_found'],
        } as never);
        const code = await expectExit(() => runCheck({ addr: 'bc1qtest' }));
        expect(code).toBe(2);
        expect(stdout).toMatch(/✗\s+fail/);
        expect(stdout).toMatch(/reasons: not_found/);
    });

    it('--json emits valid JSON and uses the same 0/2 exit codes', async () => {
        vi.mocked(sdk.check).mockResolvedValue({
            ok: true,
            sats: 100,
            days: 1,
            score: 4.6,
        } as never);
        const code = await expectExit(() => runCheck({ addr: 'bc1qtest', json: true }));
        expect(code).toBe(0);
        const parsed = JSON.parse(stdout);
        expect(parsed.ok).toBe(true);
        expect(parsed.sats).toBe(100);
    });

    // chain-read-failures PK5: nothing concluded is exit 3, never "fail ... sats: 0".
    it.each([
        ['an sdk before 1.21.0 (bad_request beside the signature)', ['sig_ok_bip322', 'bad_request', 'below_min_sats'], /chain API did not answer/],
        ['sdk 1.21.0 chain_unread', ['sig_ok_bip322', 'bad_request', 'chain_unread'], /chain API did not answer/],
        ['the UTXO cap', ['utxo_cap_unread'], /holds more coins than the chain API lists/],
    ])('exits 3 and prints unread, with no sats line, for %s', async (_w, reasons, words) => {
        vi.mocked(sdk.check).mockResolvedValue({ ok: false, sats: 0, days: 0, score: 0, reasons } as never);
        const code = await expectExit(() => runCheck({ addr: 'bc1qtest', minSats: '100000' }));
        expect(code).toBe(3);
        expect(stdout).toMatch(/^\? unread: /);
        expect(stdout).toMatch(words);
        expect(stdout).not.toMatch(/sats:|✗|fail/);
    });

    it('a refusal names its status, and --json exits 3 too', async () => {
        vi.mocked(sdk.check).mockResolvedValue({
            ok: false,
            sats: 0,
            days: 0,
            score: 0,
            reasons: ['provider_refused_unread'],
            chain_status: 403,
        } as never);
        expect(await expectExit(() => runCheck({ addr: 'bc1qtest' }))).toBe(3);
        expect(stdout).toContain('refused this lookup (HTTP 403)');
        stdout = '';
        expect(await expectExit(() => runCheck({ addr: 'bc1qtest', json: true }))).toBe(3);
        expect(JSON.parse(stdout).reasons).toEqual(['provider_refused_unread']);
    });

    it('exits 1 and prints to stderr when no subject is provided', async () => {
        const code = await expectExit(() => runCheck({}));
        expect(code).toBe(1);
        expect(stderr).toMatch(/must provide --addr, --id, or --identity/);
    });
});

describe('oc verify', () => {
    it('passes inline flags through to verify()', async () => {
        vi.mocked(sdk.verify).mockResolvedValue({
            ok: true,
            codes: ['sig_ok_bip322', 'bond_confirmed'],
            network: 'mainnet',
            attestation_id: 'b'.repeat(64),
            identities: [{ protocol: 'github', identifier: 'alice' }],
            metrics: { sats_bonded: 100, days_unspent: 1, score: 4.6 },
        } as never);
        const code = await expectExit(() =>
            runVerify({
                addr: 'bc1qtest',
                msg: 'orangecheck\n...',
                sig: 'sigdata',
                json: true,
            })
        );
        expect(code).toBe(0);
        const body = JSON.parse(stdout);
        expect(body.ok).toBe(true);
        expect(body.codes).toContain('sig_ok_bip322');
        expect(vi.mocked(sdk.verify)).toHaveBeenCalledWith({
            addr: 'bc1qtest',
            msg: 'orangecheck\n...',
            sig: 'sigdata',
            scheme: 'bip322',
        });
    });

    it('exits 3, "signature valid, coins unread", when the chain did not answer', async () => {
        vi.mocked(sdk.verify).mockResolvedValue({
            ok: false,
            codes: ['sig_ok_bip322', 'bad_request'],
            network: 'mainnet',
        } as never);
        const code = await expectExit(() => runVerify({ addr: 'bc1qtest', msg: 'orangecheck\n...', sig: 'sigdata' }));
        expect(code).toBe(3);
        expect(stdout).toMatch(/^\? signature valid, coins unread: the chain API did not answer/);
        expect(stdout).not.toMatch(/invalid/);
    });

    it('bails out with 1 when none of --addr / --msg / --sig are provided', async () => {
        const code = await expectExit(() => runVerify({}));
        expect(code).toBe(1);
        expect(stderr).toMatch(/must provide --addr/);
    });
});

describe('oc challenge issue', () => {
    it('writes the message to stdout, the nonce to stderr', async () => {
        vi.mocked(sdk.issueChallenge).mockReturnValue({
            message: 'orangecheck-auth\nnonce: abc\n...',
            nonce: 'abc',
            expiresAt: Date.now() + 1000,
            expiresAtIso: '2026-04-22T12:00:00Z',
        } as never);
        const code = await expectExit(() => runChallengeIssue({ addr: 'bc1qtest' }));
        expect(code).toBe(0);
        expect(stdout).toContain('orangecheck-auth');
        expect(stderr).toMatch(/nonce:/i);
    });
});

describe('oc discover', () => {
    it('renders the attestation list when results exist', async () => {
        vi.mocked(sdk.getAttestationsForAddress).mockResolvedValue([
            {
                attestation_id: 'a'.repeat(64),
                address: 'bc1qtest',
                scheme: 'bip322',
                identities: [{ protocol: 'github', identifier: 'alice' }],
                issued_at: '2026-04-22T00:00:00Z',
            },
        ] as never);
        const code = await expectExit(() => runDiscover({ addr: 'bc1qtest' }));
        expect(code).toBe(0);
        expect(stdout).toMatch(/1 of 1 attestation/);
        expect(stdout).toMatch(/github:alice/);
    });

    it('exits 0 with a friendly message when no attestations found', async () => {
        vi.mocked(sdk.getAttestationsForAddress).mockResolvedValue([] as never);
        const code = await expectExit(() => runDiscover({ addr: 'bc1qtest' }));
        expect(code).toBe(0);
        expect(stdout).toMatch(/no attestations found/);
    });
});

describe('oc me init', () => {
    it("points at ochk.app's projects page, where people submit, not the retired me.ochk.io one", async () => {
        const { mkdtempSync, rmSync } = await import('node:fs');
        const { tmpdir } = await import('node:os');
        const { join } = await import('node:path');
        const dir = mkdtempSync(join(tmpdir(), 'oc-me-init-'));
        try {
            await runMeInit({
                archetype: 'saas-paywall',
                projectKey: 'pk_test_x',
                domain: 'example.com',
                name: 'Example',
                out: join(dir, 'oc-config.json'),
            });
            // The address ends the line, so a terminal that links it opens the page.
            expect(stdout).toMatch(/then submit it from your project at https:\/\/ochk\.app\/me\/projects$/m);
            expect(stdout).not.toMatch(/me\.ochk\.io\/me\/projects/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('oc me test-fire', () => {
    it('refuses a subtype named after an inherited key locally, before any request', async () => {
        const fetchSpy = vi.spyOn(globalThis, 'fetch');
        for (const subtype of ['constructor', 'toString', '__proto__']) {
            stderr = '';
            const code = await expectExit(() =>
                runMeTestFire({ projectKey: 'pk_test_x', subtype })
            );
            expect(code).toBe(1);
            expect(stderr).toMatch(new RegExp(`unknown subtype "${subtype}"`));
        }
        expect(fetchSpy).not.toHaveBeenCalled();
        fetchSpy.mockRestore();
    });
});
