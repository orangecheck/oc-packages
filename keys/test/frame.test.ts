import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { sha256 } from '@noble/hashes/sha2';

import { fromB64url, fromHex, toB64url, utf8 } from '../src/bytes';
import { identityKeys } from '../src/derive';
import {
    FINISH_CHALLENGE_MIN,
    FRAME_ROUTES,
    TICKET_HEADER,
    answeredState,
    attemptPath,
    copyRequest,
    finishRequest,
    handoverRequest,
    leaveBody,
    lockFinishRequest,
    phraseFinishRequest,
    readAttempt,
    readFinished,
    readHandoverPoll,
    readLockChange,
    readLockFinished,
    readSignInCode,
    readSignInOptions,
    readSignStart,
    readStoredCopy,
    reasonWord,
    rotateFinishRequest,
    sameCopy,
    signInOptionsRequest,
    signInVerifyRequest,
} from '../src/frame';
import type { LockBundle, LockedCopy, LockedKeyCopy } from '../src/lock';
import { bindingRecord, identitySign, issuerSign } from '../src/records';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const file: Any = JSON.parse(readFileSync(join(__dirname, '..', 'test-vectors', 'keys-v1.json'), 'utf8'));
const BINDING = file.vectors.find((v: Any) => v.id === 'kr01').input.envelope;
const DID = 'did:oc:0123456789abcdef0123456789abcdef';
const ADDRESS = 'bc1q2t7hhwrqwv8s2yqqlfstrljy3eg7j9sy6lkwdx';
const NOSTR = 'c3f01bce700cc500773357a9f19917d1d9bd786a99f44f2033c0a0d3441c9574';
const ISSUER = file.burn_keys.issuer.address as string;
const OTHER = 'bc1qptsn69x93a23l8luqyksp53jun928rae9tleep';
const ID = '0b9f3c1e-7a2d-4c55-9e10-3f6a2b8c4d71';
const EXPECT = { did_oc: DID, address: ADDRESS };

/** start's answer as ochk.io builds it (oc-www takeover/steps.ts startBody). */
const attempt = (): Any => ({
    ok: true,
    takeover_id: ID,
    did_oc: DID,
    address: ADDRESS,
    nostr: NOSTR,
    binding: structuredClone(BINDING),
    issuer: ISSUER,
    since: { height: 977100, block: file.chain.headers['977100'] },
    create: { rp: { id: 'keys.ochk.app', name: 'orangecheck keys' }, challenge: 'AAAA' },
});

const COPY: LockedCopy = {
    v: 1,
    method: 'passkey',
    did_oc: DID,
    credential_id: 'Y3JlZC0x',
    address: ADDRESS,
    nonce: 'AAAAAAAAAAAAAAAA',
    ciphertext: 'c2VhbGVk',
};

const KID = toB64url(Uint8Array.from({ length: 16 }, (_, i) => i));

/** The account's bundle of {I, W} under K (lockBundle), in its exact shape. */
const BUNDLE: LockBundle = { v: 2, did_oc: DID, address: ADDRESS, kid: KID, nonce: 'AAAAAAAAAAAAAAAA', ciphertext: 'YnVuZGxl' };

/** A v2 passkey copy of K (lockKeyWithPasskey), in its exact shape. */
const KCOPY: LockedKeyCopy = {
    v: 2,
    method: 'passkey',
    did_oc: DID,
    credential_id: 'Y3JlZC0x',
    address: ADDRESS,
    kid: KID,
    nonce: 'AAAAAAAAAAAAAAAA',
    ciphertext: 'a2V5',
};

/** The account's phrase copy of I (lockWithPhrase), as lock start sends it. */
const PHRASE: LockedCopy = {
    v: 1,
    method: 'phrase',
    did_oc: DID,
    address: ADDRESS,
    nonce: 'AAAAAAAAAAAAAAAA',
    ciphertext: 'cGhyYXNl',
};

describe('the requests', () => {
    it('carry exactly the fields ochk.io reads', () => {
        const request = { record: 'r', address_sig: 'a', nostr_sig: 'n' };
        expect(handoverRequest(ID, 'fk', { id: 'reg' })).toEqual({ takeover_id: ID, frame_key: 'fk', registration: { id: 'reg' } });
        expect(copyRequest(ID, COPY)).toEqual({ takeover_id: ID, copy: COPY });
        expect(copyRequest(ID, KCOPY, BUNDLE)).toEqual({ takeover_id: ID, copy: KCOPY, bundle: BUNDLE });
        expect(finishRequest(ID, { id: 'as' }, request)).toEqual({ takeover_id: ID, assertion: { id: 'as' }, request });
        expect(lockFinishRequest(ID, { registration: { id: 'reg' }, copy: COPY, addressSig: 'sig' })).toEqual({
            change_id: ID,
            registration: { id: 'reg' },
            copy: COPY,
            address_sig: 'sig',
        });
        expect(phraseFinishRequest(ID, { copy: PHRASE, addressSig: 'sig' })).toEqual({ change_id: ID, copy: PHRASE, address_sig: 'sig' });
        const copies = [{ credential_id: KCOPY.credential_id, copy: KCOPY }];
        expect(rotateFinishRequest(ID, { bundle: BUNDLE, copies, addressSig: 'sig' })).toEqual({
            change_id: ID,
            bundle: BUNDLE,
            copies,
            address_sig: 'sig',
        });
        expect(rotateFinishRequest(ID, { bundle: BUNDLE, copies, registration: { id: 'reg' }, addressSig: 'sig' })).toEqual({
            change_id: ID,
            bundle: BUNDLE,
            copies,
            registration: { id: 'reg' },
            address_sig: 'sig',
        });
        expect(signInOptionsRequest('c'.repeat(43))).toEqual({ code_challenge: 'c'.repeat(43) });
        expect(signInVerifyRequest({ id: 'as' })).toEqual({ assertion: { id: 'as' } });
        expect(JSON.parse(leaveBody({ takeover_id: ID }, 't'))).toEqual({ takeover_id: ID, ticket: 't' });
        expect(JSON.parse(leaveBody({ change_id: ID }, 't'))).toEqual({ change_id: ID, ticket: 't' });
    });

    it('name the attempt in a GET query, encoded', () => {
        expect(attemptPath(FRAME_ROUTES.takeover.copy, ID)).toBe(`/api/auth/keys/takeover/copy?takeover_id=${ID}`);
        expect(attemptPath(FRAME_ROUTES.takeover.handover, 'a&b=c')).toBe('/api/auth/keys/takeover/handover?takeover_id=a%26b%3Dc');
    });

    it('go to these routes, with this ticket header', () => {
        expect(TICKET_HEADER).toBe('x-oc-takeover-ticket');
        expect(FRAME_ROUTES).toEqual({
            takeover: {
                start: '/api/auth/keys/takeover/start',
                handover: '/api/auth/keys/takeover/handover',
                copy: '/api/auth/keys/takeover/copy',
                finish: '/api/auth/keys/takeover/finish',
                abandon: '/api/auth/keys/takeover/abandon',
            },
            lock: { start: '/api/auth/keys/lock/start', finish: '/api/auth/keys/lock/finish', abandon: '/api/auth/keys/lock/abandon' },
            sign: { ticket: '/api/auth/keys/sign/ticket', start: '/api/auth/keys/sign/start' },
            signin: { options: '/api/auth/keys/signin/options', verify: '/api/auth/keys/signin/verify' },
        });
    });
});

describe('readAttempt', () => {
    it('reads start’s answer, its binding checked offline', () => {
        const a = attempt();
        const read = readAttempt(a, EXPECT);
        expect(read).toEqual({ ok: true, attempt: { ...a, ok: undefined } });
        expect(read.ok && Object.keys(read.attempt)).not.toContain('ok');
    });

    it('is wrong_account for another account’s well-formed attempt', () => {
        expect(readAttempt(attempt(), { did_oc: 'did:oc:ffffffffffffffffffffffffffffffff', address: ADDRESS })).toEqual({ ok: false, reason: 'wrong_account' });
        expect(readAttempt(attempt(), { did_oc: DID, address: OTHER })).toEqual({ ok: false, reason: 'wrong_account' });
    });

    it('is attempt_invalid, not wrong_account, for a malformed answer whatever account it names', () => {
        const other = { did_oc: 'did:oc:ffffffffffffffffffffffffffffffff', address: ADDRESS };
        expect(readAttempt({ ...attempt(), nostr: 'AB'.repeat(32) }, other)).toEqual({ ok: false, reason: 'attempt_invalid' });
        expect(readAttempt({ ...attempt(), takeover_id: 'take-1' }, other)).toEqual({ ok: false, reason: 'attempt_invalid' });
    });

    it('is attempt_invalid for a binding of another account than the attempt names', () => {
        const did = 'did:oc:ffffffffffffffffffffffffffffffff';
        expect(readAttempt({ ...attempt(), did_oc: did }, { did_oc: did, address: ADDRESS })).toEqual({ ok: false, reason: 'attempt_invalid' });
        expect(readAttempt({ ...attempt(), address: OTHER }, { did_oc: DID, address: OTHER })).toEqual({ ok: false, reason: 'attempt_invalid' });
    });

    const bent: [string, (a: Any) => void][] = [
        ['the binding as its text', (a) => (a.binding = JSON.stringify(a.binding))],
        ['no binding', (a) => delete a.binding],
        ['a binding whose record is changed', (a) => (a.binding.record = a.binding.record.replace('977000', '977001'))],
        ['a binding without its address signature', (a) => delete a.binding.address_sig],
        ['a binding by another issuer', (a) => (a.issuer = OTHER)],
        ['an attempt since before its binding', (a) => (a.since.height = 976999)],
        ['a since height that is not an integer', (a) => (a.since.height = '977100')],
        ['a since block that is not 64 hex', (a) => (a.since.block = 'ab')],
        ['no since', (a) => delete a.since],
        ['a takeover id that is not a uuid', (a) => (a.takeover_id = 'take-1')],
        ['a Nostr key that is not the binding’s', (a) => (a.nostr = 'ab'.repeat(32))],
        ['a Nostr key that is not 64 hex', (a) => (a.nostr = 'AB'.repeat(32))],
        ['no did_oc', (a) => delete a.did_oc],
        ['an address that is not mainnet P2WPKH', (a) => (a.address = 'tb1q2t7hhwrqwv8s2yqqlfstrljy3eg7j9sy7yv8u6')],
        ['an issuer that is not an address', (a) => (a.issuer = 'orangecheck')],
        ['no create options', (a) => delete a.create],
        ['create options that are not an object', (a) => (a.create = '{}')],
    ];
    for (const [name, bend] of bent) {
        it(`is attempt_invalid for ${name}`, () => {
            const a = attempt();
            bend(a);
            expect(readAttempt(a, EXPECT)).toEqual({ ok: false, reason: 'attempt_invalid' });
        });
    }

    it('is attempt_invalid for a binding any of whose three signatures does not verify', () => {
        const flip = (b64: string) => {
            const b = Buffer.from(b64, 'base64');
            b[b.length - 5]! ^= 1;
            return b.toString('base64');
        };
        for (const k of ['issuer_sig', 'address_sig'] as const) {
            const a = attempt();
            a.binding[k] = flip(a.binding[k]);
            expect(readAttempt(a, EXPECT), k).toEqual({ ok: false, reason: 'attempt_invalid' });
        }
        const a = attempt();
        const n: string = a.binding.nostr_sig;
        a.binding.nostr_sig = (n[0] === '0' ? '1' : '0') + n.slice(1);
        expect(readAttempt(a, EXPECT)).toEqual({ ok: false, reason: 'attempt_invalid' });
    });

    it('is attempt_invalid for a binding the user holds: another key’s, or this same key’s', () => {
        const other = attempt();
        other.binding = file.vectors.find((v: Any) => v.id === 'kr03').input.envelope;
        expect(readAttempt(other, EXPECT)).toEqual({ ok: false, reason: 'attempt_invalid' });
        const keys = identityKeys(sha256(utf8('oc-keys vector identity A')));
        expect([keys.address, keys.nostr]).toEqual([ADDRESS, NOSTR]);
        const record = bindingRecord({
            didOc: DID,
            address: ADDRESS,
            nostr: NOSTR,
            keyHolder: 'user',
            issuer: ISSUER,
            since: { height: 977000, block: file.chain.headers['977000'] },
        });
        const same = attempt();
        same.binding = { record, issuer_sig: issuerSign(record, fromHex(file.burn_keys.issuer.private_key)!), ...identitySign(record, keys) };
        expect(readAttempt(same, EXPECT)).toEqual({ ok: false, reason: 'attempt_invalid' });
    });

    it('is attempt_invalid for anything that is not an object', () => {
        for (const v of [null, undefined, 'x', 1, []]) expect(readAttempt(v, EXPECT)).toEqual({ ok: false, reason: 'attempt_invalid' });
    });
});

describe('the handover', () => {
    it('is taken when ochk.io answers awaiting_handover, and a copy when it answers copy_stored', () => {
        expect(answeredState({ ok: true, state: 'awaiting_handover' }, 'awaiting_handover')).toBe(true);
        expect(answeredState({ ok: true, state: 'copy_stored' }, 'copy_stored')).toBe(true);
        expect(answeredState({ ok: true, state: 'copy_stored' }, 'awaiting_handover')).toBe(false);
        expect(answeredState({ ok: true }, 'copy_stored')).toBe(false);
        expect(answeredState(null, 'copy_stored')).toBe(false);
    });

    it('poll reads the handover, the wait, and every other answer as ended', () => {
        const handover = { enc: 'ZW5j', ciphertext: 'Y3Q' };
        expect(readHandoverPoll({ ok: true, state: 'handed_over', handover })).toEqual({ state: 'handed_over', handover });
        expect(readHandoverPoll({ ok: true, state: 'awaiting_handover' })).toEqual({ state: 'awaiting_handover' });
        expect(readHandoverPoll({ ok: true, state: 'refused', reason: 'rate_limited' })).toEqual({ state: 'ended', reason: 'rate_limited' });
        expect(readHandoverPoll({ ok: true, state: 'expired' })).toEqual({ state: 'ended', reason: 'expired' });
        expect(readHandoverPoll({ ok: true, state: 'refused', reason: 'Not A Word' })).toEqual({ state: 'ended', reason: 'unavailable' });
        expect(readHandoverPoll({ ok: true, state: 'handed_over', handover: { enc: 'ZW5j' } })).toEqual({ state: 'ended', reason: 'unavailable' });
        expect(readHandoverPoll(null)).toEqual({ state: 'ended', reason: 'unavailable' });
    });
});

describe('readStoredCopy', () => {
    const get = (challenge: unknown, timeout?: unknown) => ({ ok: true, copy: { ...COPY }, get: { challenge, timeout, rpId: 'keys.ochk.app' } });
    const sixteen = toB64url(new Uint8Array(FINISH_CHALLENGE_MIN).fill(7));

    it('reads the copy sent and a challenge of 16 bytes or more', () => {
        expect(FINISH_CHALLENGE_MIN).toBe(16);
        expect(readStoredCopy(get(sixteen, 60000), COPY)).toEqual({ ok: true, copy: COPY, challenge: new Uint8Array(16).fill(7), timeout: 60000 });
        const long = readStoredCopy(get(toB64url(new Uint8Array(32)), undefined), COPY);
        expect(long).toEqual({ ok: true, copy: COPY, challenge: new Uint8Array(32) });
    });

    it('is attempt_invalid for a challenge under 16 bytes, missing, or not base64url', () => {
        for (const c of [toB64url(new Uint8Array(15).fill(7)), undefined, '', 'not base64url!', 'AA==', 16]) {
            expect(readStoredCopy(get(c), COPY)).toEqual({ ok: false, reason: 'attempt_invalid' });
        }
        expect(readStoredCopy({ copy: { ...COPY } }, COPY)).toEqual({ ok: false, reason: 'attempt_invalid' });
    });

    it('drops a timeout that is not a positive integer', () => {
        for (const t of [0, -1, 1.5, '60000', null]) {
            expect(readStoredCopy(get(sixteen, t), COPY)).toEqual({ ok: true, copy: COPY, challenge: new Uint8Array(16).fill(7) });
        }
    });

    it('is copy_invalid for any copy but the one sent, field by field', () => {
        for (const k of Object.keys(COPY)) {
            const changed = { ...COPY, [k]: k === 'v' ? 2 : 'x' };
            expect(readStoredCopy({ ...get(sixteen), copy: changed }, COPY)).toEqual({ ok: false, reason: 'copy_invalid' });
            const { [k as keyof LockedCopy]: _, ...missing } = COPY;
            expect(sameCopy(COPY, missing)).toBe(false);
        }
        expect(sameCopy(COPY, { ...COPY, extra: 1 })).toBe(false);
        expect(readStoredCopy({ ...get(sixteen), copy: [COPY] }, COPY)).toEqual({ ok: false, reason: 'copy_invalid' });
        expect(readStoredCopy(null, COPY)).toEqual({ ok: false, reason: 'copy_invalid' });
    });

    it('reads a v2 copy with the bundle sent beside it, and refuses either changed', () => {
        const v2 = { ok: true, copy: { ...KCOPY }, bundle: { ...BUNDLE }, get: { challenge: sixteen } };
        expect(readStoredCopy(v2, KCOPY, BUNDLE)).toEqual({ ok: true, copy: KCOPY, challenge: new Uint8Array(16).fill(7) });
        for (const k of Object.keys(BUNDLE)) {
            const bundle = { ...BUNDLE, [k]: k === 'v' ? 1 : 'x' };
            expect(readStoredCopy({ ...v2, bundle }, KCOPY, BUNDLE)).toEqual({ ok: false, reason: 'copy_invalid' });
        }
        expect(readStoredCopy({ ...v2, bundle: { ...BUNDLE, extra: 1 } }, KCOPY, BUNDLE)).toEqual({ ok: false, reason: 'copy_invalid' });
        expect(readStoredCopy({ ...v2, bundle: null }, KCOPY, BUNDLE)).toEqual({ ok: false, reason: 'copy_invalid' });
        expect(readStoredCopy({ ...v2, copy: { ...KCOPY, kid: 'x' } }, KCOPY, BUNDLE)).toEqual({ ok: false, reason: 'copy_invalid' });
        // A v1 copy is sent with no bundle, and one coming back is not what was sent.
        expect(readStoredCopy({ ...get(sixteen), bundle: BUNDLE }, COPY)).toEqual({ ok: false, reason: 'copy_invalid' });
        expect(readStoredCopy({ ...get(sixteen), bundle: null }, COPY)).toEqual({ ok: true, copy: COPY, challenge: new Uint8Array(16).fill(7) });
    });
});

describe('readFinished', () => {
    it('reads taken_over and whether its record is public, and nothing else', () => {
        expect(readFinished({ ok: true, state: 'taken_over', record: {}, record_published: true })).toEqual({ record_published: true });
        expect(readFinished({ ok: true, state: 'taken_over', record_published: false })).toEqual({ record_published: false });
        expect(readFinished({ ok: true, state: 'taken_over' })).toBeNull();
        expect(readFinished({ ok: true, state: 'taken_over', record_published: 'true' })).toBeNull();
        expect(readFinished({ ok: true, state: 'committed', record_published: true })).toBeNull();
        expect(readFinished(null)).toBeNull();
    });
});

describe('the lock', () => {
    /** lock start's answer for add_passkey (oc-www lock/changes.ts startBody). */
    const change = (): Any => ({
        ok: true,
        change_id: ID,
        operation: 'add_passkey',
        did_oc: DID,
        address: ADDRESS,
        nonce: 'cd'.repeat(32),
        copies: [{ credential_id: COPY.credential_id, transports: ['internal', 'hybrid'], copy: { ...COPY } }],
        phrase: null,
        create: { rp: { id: 'keys.ochk.app' } },
    });

    it('reads add_passkey’s start, each copy with its credential id’s bytes', () => {
        const c = change();
        expect(readLockChange(c, EXPECT)).toEqual({
            ok: true,
            change: {
                change_id: ID,
                operation: 'add_passkey',
                did_oc: DID,
                address: ADDRESS,
                nonce: c.nonce,
                copies: [{ id: new TextEncoder().encode('cred-1'), credential_id: COPY.credential_id, transports: ['internal', 'hybrid'], copy: COPY }],
                bundle: null,
                phrase: null,
                create: c.create,
            },
        });
        delete c.create;
        delete c.copies[0].transports;
        const read = readLockChange(c, EXPECT);
        expect(read.ok && read.change).not.toHaveProperty('create');
        expect(read.ok && read.change.copies[0]).not.toHaveProperty('transports');
    });

    it('is wrong_account for another account’s change', () => {
        expect(readLockChange(change(), { did_oc: DID, address: OTHER })).toEqual({ ok: false, reason: 'wrong_account' });
    });

    it('reads the phrase copy an add_passkey start sends, for a restore with the 24 words', () => {
        const c = { ...change(), phrase: { ...PHRASE } };
        const read = readLockChange(c, EXPECT);
        expect(read.ok && read.change.phrase).toEqual(PHRASE);
        // An ochk.io from before the phrase copy sends none: there is none to open.
        delete c.phrase;
        const old = readLockChange(c, EXPECT);
        expect(old.ok && old.change.phrase).toBeNull();
    });

    /** lock start's answer for phrase_copy: no create, and no phrase copy yet (one per account). */
    const phraseChange = (): Any => {
        const c = change();
        delete c.create;
        return { ...c, operation: 'phrase_copy' };
    };

    it('reads phrase_copy’s start only when phrase_copy is asked', () => {
        const c = phraseChange();
        expect(readLockChange(c, EXPECT, 'phrase_copy')).toEqual({
            ok: true,
            change: {
                change_id: ID,
                operation: 'phrase_copy',
                did_oc: DID,
                address: ADDRESS,
                nonce: c.nonce,
                copies: [{ id: new TextEncoder().encode('cred-1'), credential_id: COPY.credential_id, transports: ['internal', 'hybrid'], copy: COPY }],
                bundle: null,
                phrase: null,
            },
        });
        expect(readLockChange(change(), EXPECT, 'phrase_copy')).toEqual({ ok: false, reason: 'attempt_invalid' });
        expect(readLockChange(c, { did_oc: DID, address: OTHER }, 'phrase_copy')).toEqual({ ok: false, reason: 'wrong_account' });
    });

    it('is attempt_invalid for a phrase_copy start with create options, which no phrase copy needs', () => {
        expect(readLockChange({ ...phraseChange(), create: { rp: { id: 'keys.ochk.app' } } }, EXPECT, 'phrase_copy')).toEqual({
            ok: false,
            reason: 'attempt_invalid',
        });
    });

    const badPhrase: [string, unknown][] = [
        ['a passkey copy', { ...COPY }],
        ['a copy of another method, under no credential', { ...PHRASE, method: 'passkey' }],
        ['a phrase copy of another account', { ...PHRASE, did_oc: 'did:oc:ffffffffffffffffffffffffffffffff' }],
        ['a phrase copy of another address', { ...PHRASE, address: OTHER }],
        ['a phrase copy filed under a credential', { ...PHRASE, credential_id: COPY.credential_id }],
        ['a string', 'x'],
        ['a list', [PHRASE]],
    ];
    for (const [name, phrase] of badPhrase) {
        it(`is attempt_invalid for a phrase that is ${name}`, () => {
            expect(readLockChange({ ...change(), phrase }, EXPECT)).toEqual({ ok: false, reason: 'attempt_invalid' });
            expect(readLockChange({ ...phraseChange(), phrase }, EXPECT, 'phrase_copy')).toEqual({ ok: false, reason: 'attempt_invalid' });
        });
    }

    it('reads phrase_copy’s finish as committed, and nothing else', () => {
        expect(answeredState({ ok: true, state: 'committed' }, 'committed')).toBe(true);
        expect(answeredState({ ok: true, state: 'copy_stored' }, 'committed')).toBe(false);
        expect(answeredState(null, 'committed')).toBe(false);
    });

    const bent: [string, (c: Any) => void][] = [
        ['a change id that is not a uuid', (c) => (c.change_id = 'x')],
        ['another operation', (c) => (c.operation = 'phrase_copy')],
        ['a nonce that is not 64 hex', (c) => (c.nonce = 'cd')],
        ['no copies', (c) => (c.copies = [])],
        ['copies that are not a list', (c) => (c.copies = {})],
        ['a copy whose credential id is not base64url', (c) => (c.copies[0].credential_id = c.copies[0].copy.credential_id = '!')],
        ['a copy whose credential id is empty', (c) => (c.copies[0].credential_id = c.copies[0].copy.credential_id = '')],
        ['a copy whose credential id is not its own', (c) => (c.copies[0].copy.credential_id = 'b3RoZXI')],
        ['a phrase copy', (c) => (c.copies[0].copy.method = 'phrase')],
        ['a copy for another account', (c) => (c.copies[0].copy.did_oc = 'did:oc:ffffffffffffffffffffffffffffffff')],
        ['a copy for another address', (c) => (c.copies[0].copy.address = OTHER)],
        ['transports that are not words', (c) => (c.copies[0].transports = [1])],
        ['create options that are not an object', (c) => (c.create = 'x')],
    ];
    for (const [name, bend] of bent) {
        it(`is attempt_invalid for ${name}`, () => {
            const c = change();
            bend(c);
            expect(readLockChange(c, EXPECT)).toEqual({ ok: false, reason: 'attempt_invalid' });
        });
    }

    /** lock start's answer on an account with a bundle: every copy is v2 of the bundle's K. */
    const v2Change = (): Any => ({
        ...change(),
        copies: [{ credential_id: KCOPY.credential_id, transports: ['internal'], copy: { ...KCOPY } }],
        bundle: { ...BUNDLE },
    });

    it('reads a v2 account’s start: the bundle, and each copy of its K', () => {
        const read = readLockChange(v2Change(), EXPECT);
        expect(read.ok && read.change.bundle).toEqual(BUNDLE);
        expect(read.ok && read.change.copies.map((c) => c.copy)).toEqual([KCOPY]);
        // An ochk.io from before v2 sends no bundle: the account has none.
        const old = change();
        delete old.bundle;
        const v1 = readLockChange(old, EXPECT);
        expect(v1.ok && v1.change.bundle).toBeNull();
    });

    const mixed: [string, (c: Any) => void][] = [
        ['a v1 copy beside a bundle', (c) => (c.copies[0].copy = { ...COPY })],
        ['a v2 copy with no bundle', (c) => (c.bundle = null)],
        ['a v2 copy of another K', (c) => (c.copies[0].copy.kid = toB64url(new Uint8Array(16).fill(9)))],
        ['a bundle of another account', (c) => (c.bundle.did_oc = 'did:oc:ffffffffffffffffffffffffffffffff')],
        ['a bundle of another address', (c) => (c.bundle.address = OTHER)],
        ['a bundle with a kid of 15 bytes', (c) => (c.bundle.kid = c.copies[0].copy.kid = toB64url(new Uint8Array(15)))],
        ['a bundle with an extra field', (c) => (c.bundle.extra = 1)],
        ['a bundle of version 1', (c) => (c.bundle.v = 1)],
        ['a bundle that is a list', (c) => (c.bundle = [BUNDLE])],
    ];
    for (const [name, bend] of mixed) {
        it(`is attempt_invalid for ${name}`, () => {
            const c = v2Change();
            bend(c);
            expect(readLockChange(c, EXPECT)).toEqual({ ok: false, reason: 'attempt_invalid' });
        });
    }

    /** lock start's answer for wallet_rotate, at a depth fixed at its ticket. */
    const rotateChange = (depth: string): Any => {
        const c = v2Change();
        delete c.create;
        return { ...c, operation: 'wallet_rotate', depth };
    };

    it('reads wallet_rotate’s start with its depth, only when wallet_rotate is asked', () => {
        for (const depth of ['new_words', 'new_lock', 'restore']) {
            const read = readLockChange(rotateChange(depth), EXPECT, 'wallet_rotate');
            expect(read.ok && read.change).toMatchObject({ operation: 'wallet_rotate', depth, bundle: BUNDLE });
            expect(readLockChange(rotateChange(depth), EXPECT)).toEqual({ ok: false, reason: 'attempt_invalid' });
        }
        // A v1 account rotates too, and the rotation makes its K.
        const v1 = { ...change(), operation: 'wallet_rotate', depth: 'new_words' };
        delete v1.create;
        const read = readLockChange(v1, EXPECT, 'wallet_rotate');
        expect(read.ok && read.change).toMatchObject({ depth: 'new_words', bundle: null });
        // Only a rotation names a depth.
        expect(readLockChange({ ...change(), depth: 'new_words' }, EXPECT)).toEqual({ ok: false, reason: 'attempt_invalid' });
        const added = readLockChange(change(), EXPECT);
        expect(added.ok && added.change).not.toHaveProperty('depth');
    });

    it('is attempt_invalid for a rotation with no depth or another one', () => {
        for (const depth of [undefined, null, '', 'new_key', 'NEW_WORDS', 1]) {
            expect(readLockChange(rotateChange(depth as string), EXPECT, 'wallet_rotate')).toEqual({ ok: false, reason: 'attempt_invalid' });
        }
    });

    it('takes create options for a rotation only at a restore, which makes the new passkey', () => {
        const create = { rp: { id: 'keys.ochk.app' } };
        const read = readLockChange({ ...rotateChange('restore'), create }, EXPECT, 'wallet_rotate');
        expect(read.ok && read.change.create).toEqual(create);
        for (const depth of ['new_words', 'new_lock']) {
            expect(readLockChange({ ...rotateChange(depth), create }, EXPECT, 'wallet_rotate')).toEqual({ ok: false, reason: 'attempt_invalid' });
        }
    });

    it('finish is read as committed only for the passkey sent', () => {
        const done = { ok: true, state: 'committed', credential_id: 'cred', another_device: true };
        expect(readLockFinished(done, 'cred')).toEqual({ another_device: true });
        expect(readLockFinished({ ...done, another_device: false }, 'cred')).toEqual({ another_device: false });
        expect(readLockFinished(done, 'other')).toBeNull();
        expect(readLockFinished({ ...done, state: 'taken_over' }, 'cred')).toBeNull();
        expect(readLockFinished({ ...done, another_device: undefined }, 'cred')).toBeNull();
        expect(readLockFinished(null, 'cred')).toBeNull();
    });
});

describe('sign', () => {
    const OPENER = 'https://chat.ochk.io';
    const SIGN_EXPECT = { ...EXPECT, opener: OPENER };
    const CHALLENGE = Uint8Array.from({ length: 32 }, (_, i) => i);
    /** sign start's answer as the phase 2 note (section 4.2) has ochk.io build it. */
    const start = (): Any => ({
        ok: true,
        sign_id: ID,
        purpose: 'device_bind',
        opener: OPENER,
        did_oc: DID,
        address: ADDRESS,
        copies: [{ credential_id: COPY.credential_id, transports: ['internal'], copy: { ...COPY } }],
        get: { challenge: toB64url(CHALLENGE) },
    });

    it('has its own routes, which no takeover or lock route shares', () => {
        const all = Object.values(FRAME_ROUTES).flatMap((r) => Object.values(r));
        expect(new Set(all).size).toBe(all.length);
    });

    it('reads start, each copy with its credential id’s bytes, and the unlock’s challenge', () => {
        expect(readSignStart(start(), SIGN_EXPECT, 'device_bind')).toEqual({
            ok: true,
            start: {
                sign_id: ID,
                purpose: 'device_bind',
                opener: OPENER,
                did_oc: DID,
                address: ADDRESS,
                copies: [{ id: fromB64url(COPY.credential_id!), credential_id: COPY.credential_id, transports: ['internal'], copy: COPY }],
                bundle: null,
                challenge: CHALLENGE,
                text_sha256: null,
            },
        });
        expect(readSignStart({ ...start(), text_sha256: null }, SIGN_EXPECT, 'device_bind')).toMatchObject({ ok: true });
    });

    it('reads a wallet link’s or unlink’s start with the id of the record ochk.io built, and refuses one without it', () => {
        const id = 'ab'.repeat(32);
        for (const purpose of ['wallet_link', 'wallet_unlink'] as const) {
            const c = { ...start(), purpose, text_sha256: id };
            const read = readSignStart(c, SIGN_EXPECT, purpose);
            expect(read.ok && [read.start.purpose, read.start.text_sha256]).toEqual([purpose, id]);
            for (const text_sha256 of [undefined, null, '', id.toUpperCase(), id.slice(2), `${id}00`, 1]) {
                expect(readSignStart({ ...c, text_sha256 }, SIGN_EXPECT, purpose)).toEqual({ ok: false, reason: 'attempt_invalid' });
            }
        }
        // A record id on another purpose's start: ochk.io and the window disagree on what is signed.
        expect(readSignStart({ ...start(), text_sha256: id }, SIGN_EXPECT, 'device_bind')).toEqual({ ok: false, reason: 'attempt_invalid' });
        expect(readSignStart({ ...start(), purpose: 'wallet_link', text_sha256: id }, SIGN_EXPECT, 'device_bind')).toEqual({
            ok: false,
            reason: 'attempt_invalid',
        });
    });

    it('reads a v2 account’s start: the bundle, and each copy of its K', () => {
        const c = { ...start(), copies: [{ credential_id: KCOPY.credential_id, copy: { ...KCOPY } }], bundle: { ...BUNDLE } };
        const read = readSignStart(c, SIGN_EXPECT, 'device_bind');
        expect(read.ok && read.start.bundle).toEqual(BUNDLE);
        expect(read.ok && read.start.copies.map((x) => x.copy)).toEqual([KCOPY]);
        for (const bend of [{ bundle: null }, { bundle: { ...BUNDLE, address: OTHER } }, { copies: [{ credential_id: COPY.credential_id, copy: COPY }] }]) {
            expect(readSignStart({ ...c, ...bend }, SIGN_EXPECT, 'device_bind')).toEqual({ ok: false, reason: 'attempt_invalid' });
        }
    });

    it('is wrong_account for another account, and wrong_opener for a ticket issued to another origin', () => {
        expect(readSignStart(start(), { ...SIGN_EXPECT, address: OTHER }, 'device_bind')).toEqual({ ok: false, reason: 'wrong_account' });
        expect(readSignStart(start(), { ...SIGN_EXPECT, opener: 'https://vault.ochk.io' }, 'device_bind')).toEqual({
            ok: false,
            reason: 'wrong_opener',
        });
    });

    const bent: [string, (c: Any) => void][] = [
        ['no opener', (c) => delete c.opener],
        ['an opener with a path', (c) => (c.opener = `${OPENER}/`)],
        ['an opener that is not a URL', (c) => (c.opener = 'chat.ochk.io')],
        ['another purpose than the one asked', (c) => (c.purpose = 'device_revoke')],
        ['a sign id that is not a uuid', (c) => (c.sign_id = 'x')],
        ['a did that is not a did:oc', (c) => (c.did_oc = 'did:key:z6Mk')],
        ['an address that is not mainnet P2WPKH', (c) => (c.address = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx')],
        ['no get', (c) => delete c.get],
        ['a challenge of 15 bytes', (c) => (c.get.challenge = toB64url(CHALLENGE.slice(0, 15)))],
        ['no copies', (c) => (c.copies = [])],
        ['a phrase copy', (c) => (c.copies[0].copy.method = 'phrase')],
        ['a copy for another address', (c) => (c.copies[0].copy.address = OTHER)],
    ];
    for (const [name, bend] of bent) {
        it(`is attempt_invalid for ${name}`, () => {
            const c = start();
            bend(c);
            expect(readSignStart(c, SIGN_EXPECT, 'device_bind')).toEqual({ ok: false, reason: 'attempt_invalid' });
        });
    }

    it('never throws on what JSON.parse could give', () => {
        for (const v of [undefined, null, 0, 'x', [], [start()], { ...start(), copies: null, get: 1 }]) {
            expect(readSignStart(v, SIGN_EXPECT, 'device_bind')).toEqual({ ok: false, reason: 'attempt_invalid' });
        }
    });
});

describe('sign-in with a lock passkey (frame note 7.4)', () => {
    const CHALLENGE = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
    const TICKET = 'T'.repeat(43);
    /** signin/options' answer (oc-www lock/signin.ts signInOptions). */
    const options = (): Any => ({
        ok: true,
        ticket: TICKET,
        expires_in: 300,
        get: { rpId: 'keys.ochk.app', challenge: toB64url(CHALLENGE), allowCredentials: [], userVerification: 'required', timeout: 60000 },
    });

    it('reads the options: the ticket, the rp ID and the challenge’s bytes', () => {
        expect(readSignInOptions(options())).toEqual({ ticket: TICKET, rpId: 'keys.ochk.app', challenge: CHALLENGE, timeout: 60000 });
        const o = options();
        delete o.get.timeout;
        expect(readSignInOptions(o)).toEqual({ ticket: TICKET, rpId: 'keys.ochk.app', challenge: CHALLENGE });
    });

    const bent: [string, (o: Any) => void][] = [
        ['no ticket', (o) => delete o.ticket],
        ['a ticket of 15 characters', (o) => (o.ticket = 'T'.repeat(15))],
        ['a ticket that is not base64url', (o) => (o.ticket = `${'T'.repeat(42)}=`)],
        ['no get', (o) => delete o.get],
        ['no rp ID', (o) => delete o.get.rpId],
        ['a challenge of 15 bytes', (o) => (o.get.challenge = toB64url(CHALLENGE.slice(0, 15)))],
        ['a challenge that is not base64url', (o) => (o.get.challenge = '!!!!')],
    ];
    for (const [name, bend] of bent) {
        it(`is null for ${name}`, () => {
            const o = options();
            bend(o);
            expect(readSignInOptions(o)).toBeNull();
        });
    }

    it('reads verify’s one-time code, and nothing else', () => {
        const code = 'c'.repeat(43);
        expect(readSignInCode({ ok: true, code, expires_in: 60 })).toEqual({ code });
        for (const v of [{ code: 'c'.repeat(42) }, { code: 'c'.repeat(44) }, { code: `${'c'.repeat(42)}=` }, { code: 7 }, {}, null, 'x']) {
            expect(readSignInCode(v)).toBeNull();
        }
    });

    it('never throws on what JSON.parse could give', () => {
        for (const v of [undefined, null, 0, 'x', [], [options()], { ...options(), get: 1 }]) expect(readSignInOptions(v)).toBeNull();
    });
});

describe('reasonWord', () => {
    it('passes ochk.io’s words and nothing else', () => {
        for (const w of ['expired', 'ticket_invalid', 'a1']) expect(reasonWord(w)).toBe(w);
        for (const w of ['', 'Expired', '1a', 'a b', 'a'.repeat(65), 7, null]) expect(reasonWord(w)).toBeNull();
    });
});
