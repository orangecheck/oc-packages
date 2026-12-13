import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { verifySignature } from '@orangecheck/bip322';
import { buildBindingStatement, buildRevocationStatement } from '@orangecheck/lock-device';
import { issueChallenge } from '@orangecheck/sdk';

import { fromHex } from '../src/bytes';
import { identityKeys } from '../src/derive';
import { parseRecord, recordId, walletLinkRecord, walletUnlinkRecord } from '../src/records';
import { signFor, signable } from '../src/sign';

type Any = any;
const file: Any = JSON.parse(readFileSync(join(__dirname, '..', 'test-vectors', 'keys-v1.json'), 'utf8'));
const accepted: Any[] = file.vectors.find((v: Any) => v.id === 'kg01').cases;
const caseOf = (purpose: string): Any => accepted.find((c: Any) => c.name === purpose).input;
const KEY_A = identityKeys(fromHex(file.vectors.find((v: Any) => v.id === 'kd01').input.identity_secret)!);
const KEY_B = identityKeys(fromHex('11'.repeat(32))!);

const REPROOF = caseOf('reproof');
const BIND = caseOf('device_bind');
const REVOKE = caseOf('device_revoke');
const LINK = caseOf('wallet_link');
const UNLINK = caseOf('wallet_unlink');
const CTX = { didOc: REPROOF.ctx.did_oc, address: REPROOF.ctx.address, now: REPROOF.ctx.now };
/** The context sign start gives the window for a case: a wallet purpose's names the record id. */
const ctxOf = (c: Any) => (c.ctx.text_sha256 === undefined ? CTX : { ...CTX, textSha256: c.ctx.text_sha256 });

describe('the builders the pages use make exactly the texts the window signs', () => {
    it('sdk issueChallenge, as ochk.io issues a sudo challenge, makes the re-proof text', () => {
        const f = REPROOF.fields;
        const issued = new Date(f.issued_at);
        const { message } = issueChallenge({
            address: f.address,
            nonce: f.nonce,
            audience: f.audience,
            purpose: f.purpose,
            now: issued,
            ttlSeconds: (Date.parse(f.expires_at) - issued.getTime()) / 1000,
        });
        expect(message).toBe(REPROOF.text);
    });

    it('lock-device buildBindingStatement, given a nostr_pk, makes the bind text', () => {
        expect(buildBindingStatement(BIND.fields)).toBe(BIND.text);
    });

    it('lock-device buildRevocationStatement makes the revocation text', () => {
        expect(buildRevocationStatement(REVOKE.fields)).toBe(REVOKE.text);
    });

    it('walletLinkRecord and walletUnlinkRecord, as ochk.io builds them, make the wallet texts, named by their ids', () => {
        expect(walletLinkRecord(LINK.fields)).toBe(LINK.text);
        expect(walletUnlinkRecord(UNLINK.fields)).toBe(UNLINK.text);
        expect([LINK.ctx.text_sha256, UNLINK.ctx.text_sha256]).toEqual([recordId(LINK.text), recordId(UNLINK.text)]);
        // The unlink ends the link the vectors hold.
        expect(UNLINK.fields.link).toBe(recordId(LINK.text));
    });
});

describe('a wallet link or unlink', () => {
    const LINK_CTX = ctxOf(LINK);
    const UNLINK_CTX = ctxOf(UNLINK);

    it('signs only the record whose id sign start named, at any clock: a record carries no time of its own to check', () => {
        expect(signable('wallet_link', LINK.text, LINK_CTX)).toEqual({ ok: true });
        expect(signable('wallet_unlink', UNLINK.text, UNLINK_CTX)).toEqual({ ok: true });
        expect(signable('wallet_link', LINK.text, { ...LINK_CTX, now: 0 })).toEqual({ ok: true });
        expect(signable('wallet_link', LINK.text, UNLINK_CTX)).toEqual({ ok: false, reason: 'text_refused' });
        expect(signable('wallet_unlink', UNLINK.text, LINK_CTX)).toEqual({ ok: false, reason: 'text_refused' });
    });

    it('refuses the right record for another did or another address', () => {
        expect(signable('wallet_link', LINK.text, { ...LINK_CTX, didOc: 'did:oc:' + 'f'.repeat(32) })).toEqual({
            ok: false,
            reason: 'text_refused',
        });
        expect(signable('wallet_link', LINK.text, { ...LINK_CTX, address: KEY_B.address })).toEqual({ ok: false, reason: 'text_refused' });
        expect(signable('wallet_unlink', UNLINK.text, { ...UNLINK_CTX, address: KEY_B.address })).toEqual({
            ok: false,
            reason: 'text_refused',
        });
    });

    it('refuses a record ochk.io named but did not build to the letter: an id of the bytes is not an id of the fields', () => {
        // Same fields, so parseRecord reads the same record, but not the canonical bytes: refused before the id is read.
        const crlf = LINK.text.replace(/\n/g, '\r\n');
        expect(parseRecord(crlf)).toBeNull();
        expect(signable('wallet_link', crlf, { ...LINK_CTX, textSha256: recordId(crlf) })).toEqual({ ok: false, reason: 'text_refused' });
        // A record for this account whose id is the one named, but of the other type.
        const asLink = UNLINK.text.replace('oc-attest-key:wallet-unlink:v1', 'oc-attest-key:wallet-link:v1');
        expect(signable('wallet_link', asLink, { ...LINK_CTX, textSha256: recordId(asLink) })).toEqual({ ok: false, reason: 'text_refused' });
    });

    it("refuses a wallet purpose's context that names no record id with a TypeError: the caller's mistake", () => {
        for (const textSha256 of [undefined, '', LINK.ctx.text_sha256.toUpperCase(), LINK.ctx.text_sha256.slice(2), 1]) {
            const ctx = { ...CTX, textSha256 } as never;
            expect(() => signable('wallet_link', LINK.text, ctx)).toThrow(TypeError);
            expect(() => signable('wallet_unlink', UNLINK.text, ctx)).toThrow(TypeError);
        }
        // The other purposes read no record id, and ignore one.
        expect(signable('reproof', REPROOF.text, { ...CTX, textSha256: 'x' } as never)).toEqual({ ok: true });
    });
});

describe('signable', () => {
    const at = (ms: number) => ({ ...CTX, now: CTX.now + ms });

    it('takes each text up to its edges, and not a millisecond past', () => {
        const issued = Date.parse(REPROOF.fields.issued_at);
        const expires = Date.parse(REPROOF.fields.expires_at);
        const created = Date.parse(BIND.fields.created_at);
        const revoked = Date.parse(REVOKE.fields.revoked_at);
        const edges: [string, string, number, boolean][] = [
            ['reproof', REPROOF.text, expires - CTX.now, true],
            ['reproof', REPROOF.text, expires - CTX.now + 1, false],
            ['reproof', REPROOF.text, issued - 120_000 - CTX.now, true],
            ['reproof', REPROOF.text, issued - 120_001 - CTX.now, false],
            ['device_bind', BIND.text, created + 600_000 - CTX.now, true],
            ['device_bind', BIND.text, created + 600_001 - CTX.now, false],
            ['device_bind', BIND.text, created - 600_000 - CTX.now, true],
            ['device_bind', BIND.text, created - 600_001 - CTX.now, false],
            ['device_revoke', REVOKE.text, revoked + 600_000 - CTX.now, true],
            ['device_revoke', REVOKE.text, revoked + 600_001 - CTX.now, false],
            ['device_revoke', REVOKE.text, revoked - 600_000 - CTX.now, true],
            ['device_revoke', REVOKE.text, revoked - 600_001 - CTX.now, false],
        ];
        for (const [purpose, text, shift, ok] of edges) {
            const want = ok ? { ok: true } : { ok: false, reason: 'text_refused' };
            expect([purpose, shift, signable(purpose as never, text, at(shift))]).toEqual([purpose, shift, want]);
        }
    });

    it('takes a challenge of exactly ten minutes, and not one second more', () => {
        const ten = REPROOF.text.replace(REPROOF.fields.expires_at, new Date(Date.parse(REPROOF.fields.issued_at) + 600_000).toISOString().slice(0, 19) + 'Z');
        const more = REPROOF.text.replace(REPROOF.fields.expires_at, new Date(Date.parse(REPROOF.fields.issued_at) + 601_000).toISOString().slice(0, 19) + 'Z');
        expect(signable('reproof', ten, CTX)).toEqual({ ok: true });
        expect(signable('reproof', more, CTX)).toEqual({ ok: false, reason: 'text_refused' });
        // Issued a minute ahead and expiring in thirty seconds: live, recent, short, and backwards.
        const iso = (ms: number) => `${new Date(CTX.now + ms).toISOString().slice(0, 19)}Z`;
        const backwards = REPROOF.text
            .replace(REPROOF.fields.issued_at, iso(60_000))
            .replace(REPROOF.fields.expires_at, iso(30_000));
        expect(signable('reproof', backwards, CTX)).toEqual({ ok: false, reason: 'text_refused' });
    });

    it('takes a statement time in whole seconds as well as milliseconds', () => {
        const whole = BIND.text.replace(BIND.fields.created_at, `${BIND.fields.created_at.slice(0, 19)}Z`);
        expect(signable('device_bind', whole, CTX)).toEqual({ ok: true });
        const micro = BIND.text.replace(BIND.fields.created_at, BIND.fields.created_at.replace('Z', '1Z'));
        expect(signable('device_bind', micro, CTX)).toEqual({ ok: false, reason: 'text_refused' });
        // ES reads 24:00 as the next midnight; the window reads only a time written as it is meant.
        const midnight = BIND.text.replace(BIND.fields.created_at, '2026-12-03T24:00:00.000Z');
        expect(signable('device_bind', midnight, { ...CTX, now: Date.UTC(2026, 11, 4) })).toEqual({ ok: false, reason: 'text_refused' });
        const written = BIND.text.replace(BIND.fields.created_at, '2026-12-04T00:00:00.000Z');
        expect(signable('device_bind', written, { ...CTX, now: Date.UTC(2026, 11, 4) })).toEqual({ ok: true });
    });

    it('refuses a text for another account than the one in the context', () => {
        const other = { ...CTX, address: KEY_B.address };
        for (const c of [REPROOF, BIND, REVOKE]) {
            expect(signable(c.purpose, c.text, other)).toEqual({ ok: false, reason: 'text_refused' });
        }
        expect(signable('reproof', REPROOF.text, { ...CTX, didOc: 'did:oc:' + 'f'.repeat(32) })).toEqual({
            ok: false,
            reason: 'text_refused',
        });
    });

    it('refuses what is not a text, and a purpose it does not have, without throwing', () => {
        for (const text of [undefined, null, 1, {}, ['x']]) {
            expect(signable('reproof', text as never, CTX)).toEqual({ ok: false, reason: 'text_refused' });
        }
        for (const purpose of ['login', 'attestation', '', 'REPROOF', undefined]) {
            expect(signable(purpose as never, REPROOF.text, CTX)).toEqual({ ok: false, reason: 'purpose_refused' });
        }
    });

    it("refuses a context that names no account or no clock with a TypeError: the caller's mistake", () => {
        const bad = [
            undefined,
            { ...CTX, didOc: 'did:oc:ABC' },
            { ...CTX, address: 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx' },
            { ...CTX, now: Number.NaN },
            { ...CTX, now: String(CTX.now) },
        ];
        for (const ctx of bad) expect(() => signable('reproof', REPROOF.text, ctx as never)).toThrow(TypeError);
    });
});

describe('signFor', () => {
    it("signs each text with the identity address's key, as the vectors hold, and the signature verifies", () => {
        expect(accepted.map((c: Any) => c.name)).toEqual(['reproof', 'device_bind', 'device_revoke', 'wallet_link', 'wallet_unlink']);
        for (const c of accepted) {
            const got = signFor(c.input.purpose, c.input.text, KEY_A, ctxOf(c.input));
            expect(got).toEqual(c.expected);
            expect(verifySignature(CTX.address, c.input.text, (got as { signature: string }).signature)).toBe(true);
        }
    });

    it('signs nothing signable refuses, and nothing with a key of another address', () => {
        expect(signFor('reproof', `${REPROOF.text}\n`, KEY_A, CTX)).toEqual({ ok: false, reason: 'text_refused' });
        expect(signFor('login' as never, REPROOF.text, KEY_A, CTX)).toEqual({ ok: false, reason: 'purpose_refused' });
        expect(signFor('reproof', REPROOF.text, KEY_B, CTX)).toEqual({ ok: false, reason: 'wrong_account' });
        expect(signFor('wallet_link', LINK.text, KEY_B, ctxOf(LINK))).toEqual({ ok: false, reason: 'wrong_account' });
    });
});
