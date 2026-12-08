/**
 * `verifyBalanceStatement`: check a signed balance statement from
 * me.ochk.io (`oc-me-balance` v1 or v2, `GET /api/me/balance/statement`)
 * offline, against the envelope keys you hold. It says what orangecheck's
 * ledger records for an account at a named Bitcoin block; it is not a claim
 * on funds and not a proof of reserves. v2 also names the account's own
 * identity key and who holds it, so the statement points at the public
 * binding record.
 *
 *   const keys = await (await fetch('https://me.ochk.io/.well-known/oc-envelope-jwks.json')).json();
 *   const result = await verifyBalanceStatement(saved.statement, keys);
 *   if (result.ok) console.log(result.statement.balance_sats);
 *
 * A saved statement carries the key that signed it (`key`), so
 * `verifyBalanceStatement(saved.statement, [saved.key])` checks it with no
 * fetch, once you trust that key.
 */
import { importJWK } from 'jose';

import {
    base64ToBytes,
    bytesToHex,
    hexToBytes,
    sha256,
    verifyEd25519,
    type AuthKey,
    type OcEnvelopePublicJwk,
} from './identity';

/** The statement's own words. */
export const BALANCE_STATEMENT_TEXT = "The balance orangecheck's ledger records for this account.";

/** The signed fields of v1, in the order me.ochk.io encodes them. */
const FIELDS_V1 = [
    'v',
    'kind',
    'did_oc',
    'did_ocs',
    'as_of',
    'as_of_height',
    'as_of_block',
    'balance_sats',
    'vested_sats',
    'maturing_sats',
    'pending_distributions_sats',
    'distributable_sats',
    'ledger_sha256',
    'held_by',
    'statement',
] as const;

/** v2: v1's fields, with the account's identity key after `did_ocs`. */
const FIELDS_V2 = [...FIELDS_V1.slice(0, 4), 'identity_key', ...FIELDS_V1.slice(4)] as const;

/** The identity key's fields, in the order me.ochk.io encodes them. */
const KEY_FIELDS = ['address', 'key_holder', 'binding_id', 'takeover_id'] as const;

const SATS = [
    'balance_sats',
    'vested_sats',
    'maturing_sats',
    'pending_distributions_sats',
    'distributable_sats',
] as const;

/** The account's own identity key as a v2 statement names it. */
export interface StatementIdentityKey {
    /** Null only while orangecheck holds the key and its binding has not read back. */
    address: string | null;
    key_holder: 'orangecheck' | 'user';
    /** The binding record's id: find it on the relays; it names the same did:oc and address. */
    binding_id: string;
    /** Null while orangecheck holds the key; the takeover record's id once the holder has it. */
    takeover_id: string | null;
}

interface BalanceStatementFields {
    /** sha256 of the canonical bytes. */
    id: string;
    kind: 'oc-me-balance';
    did_oc: string;
    did_ocs: string[];
    as_of: string;
    as_of_height: number;
    as_of_block: string;
    balance_sats: number;
    vested_sats: number;
    maturing_sats: number;
    pending_distributions_sats: number;
    distributable_sats: number;
    ledger_sha256: string;
    held_by: 'orangecheck';
    statement: string;
}

export interface BalanceStatementV1 extends BalanceStatementFields {
    v: 1;
}

export interface BalanceStatementV2 extends BalanceStatementFields {
    v: 2;
    /** Null when the account has no identity key of its own: a wallet's, a retired one, or none made. */
    identity_key: StatementIdentityKey | null;
}

export type BalanceStatement = BalanceStatementV1 | BalanceStatementV2;

/** What `GET /api/me/balance/statement` answers as `statement`. */
export interface WrappedBalanceStatement {
    id: string;
    id_scheme: 'sha256';
    digest_sha256: string;
    canonical_b64: string;
    canonical_hex?: string;
    signature: { alg: 'EdDSA'; kid: string; sig_hex: string; sig_b64?: string };
}

export type BalanceStatementRefusal =
    | 'malformed'
    | 'not_canonical'
    | 'id_mismatch'
    | 'unknown_kid'
    | 'bad_signature';

export type BalanceStatementResult =
    | { ok: true; statement: BalanceStatement }
    | { ok: false; reason: BalanceStatementRefusal; detail: string };

const HEX64 = /^[0-9a-f]{64}$/;
const ADDRESS = /^(bc1|tb1|bcrt1)[02-9ac-hj-np-z]{8,87}$/;
const AS_OF = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const refuse = (reason: BalanceStatementRefusal, detail: string): BalanceStatementResult => ({
    ok: false,
    reason,
    detail,
});

function isObject(x: unknown): x is Record<string, unknown> {
    return !!x && typeof x === 'object' && !Array.isArray(x);
}

const isSats = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

const fieldsFor = (o: Record<string, unknown>): readonly string[] => (o.v === 2 ? FIELDS_V2 : FIELDS_V1);

const exactly = (o: Record<string, unknown>, fields: readonly string[]): boolean => {
    const keys = Object.keys(o);
    return keys.length === fields.length && fields.every((k, i) => keys[i] === k);
};

/** Why a v2 statement's identity key is not one, or null when it is one or null. */
function keyProblem(k: unknown): string | null {
    if (k === null) return null;
    if (!isObject(k) || !exactly(k, KEY_FIELDS)) {
        return `identity_key must be null or exactly ${KEY_FIELDS.join(', ')}, in that order`;
    }
    if (k.key_holder !== 'orangecheck' && k.key_holder !== 'user') {
        return 'identity_key.key_holder must be orangecheck or user';
    }
    if (typeof k.binding_id !== 'string' || !HEX64.test(k.binding_id)) return 'identity_key.binding_id must be 64 hex';
    const held = k.key_holder === 'orangecheck';
    if (held ? k.takeover_id !== null : typeof k.takeover_id !== 'string' || !HEX64.test(k.takeover_id)) {
        return 'identity_key.takeover_id must be null while orangecheck holds the key, else 64 hex';
    }
    if (k.address === null ? !held : typeof k.address !== 'string' || !ADDRESS.test(k.address)) {
        return 'identity_key.address must be a Bitcoin address, or null only while orangecheck holds the key';
    }
    return null;
}

/** Why the signed fields are not a statement, or null when they are one. */
function shapeProblem(o: Record<string, unknown>): string | null {
    const fields = fieldsFor(o);
    if (!exactly(o, fields)) return `fields must be exactly ${fields.join(', ')}, in that order`;
    if ((o.v !== 1 && o.v !== 2) || o.kind !== 'oc-me-balance') return 'not an oc-me-balance v1 or v2 statement';
    if (o.v === 2) {
        const problem = keyProblem(o.identity_key);
        if (problem) return problem;
    }
    if (o.held_by !== 'orangecheck') return 'held_by must be orangecheck';
    if (o.statement !== BALANCE_STATEMENT_TEXT) return 'statement text is not the one me.ochk.io signs';
    if (typeof o.did_oc !== 'string' || !o.did_oc) return 'did_oc missing';
    if (
        !Array.isArray(o.did_ocs) ||
        !o.did_ocs.every((d) => typeof d === 'string') ||
        !o.did_ocs.includes(o.did_oc) ||
        o.did_ocs.some((d, i, all) => i > 0 && !(all[i - 1]! < d))
    ) {
        return 'did_ocs must be sorted, without repeats, and include did_oc';
    }
    if (typeof o.as_of !== 'string' || !AS_OF.test(o.as_of)) return 'as_of must be ISO 8601 UTC, whole seconds';
    if (!isSats(o.as_of_height) || o.as_of_height === 0) return 'as_of_height must be a block height';
    if (typeof o.as_of_block !== 'string' || !HEX64.test(o.as_of_block)) return 'as_of_block must be a block hash';
    for (const k of SATS) if (!isSats(o[k])) return `${k} must be a whole number of sats, not negative`;
    const s = o as Record<(typeof SATS)[number], number>;
    if (!(s.distributable_sats <= s.vested_sats && s.vested_sats <= s.balance_sats)) {
        return 'distributable_sats <= vested_sats <= balance_sats must hold';
    }
    if (typeof o.ledger_sha256 !== 'string' || !HEX64.test(o.ledger_sha256)) return 'ledger_sha256 must be 64 hex';
    return null;
}

/** One key per kid from what you pass: a JWKS document or a list of JWKs. */
async function keyFor(
    jwks: { keys: OcEnvelopePublicJwk[] } | OcEnvelopePublicJwk[],
    kid: string
): Promise<AuthKey | null> {
    const list = Array.isArray(jwks) ? jwks : isObject(jwks) && Array.isArray(jwks.keys) ? jwks.keys : [];
    const jwk = list.find((k) => isObject(k) && k.kid === kid);
    if (!jwk) return null;
    try {
        return (await importJWK(jwk, 'EdDSA')) as AuthKey;
    } catch {
        return null;
    }
}

/**
 * Verify a wrapped balance statement against envelope keys you hold. Pure
 * and offline: it fetches nothing. Checks in order and stops at the first
 * failure: shape (`malformed`), canonical form (`not_canonical`), id and
 * digest (`id_mismatch`), the kid among your keys (`unknown_kid`), and the
 * Ed25519 signature (`bad_signature`). Never throws.
 */
export async function verifyBalanceStatement(
    wrapped: unknown,
    jwks: { keys: OcEnvelopePublicJwk[] } | OcEnvelopePublicJwk[]
): Promise<BalanceStatementResult> {
    if (
        !isObject(wrapped) ||
        typeof wrapped.id !== 'string' ||
        wrapped.id_scheme !== 'sha256' ||
        typeof wrapped.digest_sha256 !== 'string' ||
        typeof wrapped.canonical_b64 !== 'string' ||
        !isObject(wrapped.signature) ||
        wrapped.signature.alg !== 'EdDSA' ||
        typeof wrapped.signature.kid !== 'string' ||
        typeof wrapped.signature.sig_hex !== 'string'
    ) {
        return refuse('malformed', 'not a wrapped statement: id, id_scheme sha256, digest_sha256, canonical_b64, signature');
    }
    const bytes = base64ToBytes(wrapped.canonical_b64);
    if (!bytes) return refuse('malformed', 'canonical_b64 is not base64');
    if (wrapped.canonical_hex !== undefined && wrapped.canonical_hex !== bytesToHex(bytes)) {
        return refuse('malformed', 'canonical_hex and canonical_b64 differ');
    }
    let text: string;
    let parsed: unknown;
    try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        parsed = JSON.parse(text);
    } catch {
        return refuse('malformed', 'the signed bytes are not UTF-8 JSON');
    }
    if (!isObject(parsed)) return refuse('malformed', 'the signed bytes are not a JSON object');
    const problem = shapeProblem(parsed);
    if (problem) return refuse('malformed', problem);

    const ordered = Object.fromEntries(fieldsFor(parsed).map((k) => [k, parsed[k]]));
    if (JSON.stringify(ordered) !== text) {
        return refuse('not_canonical', 'the signed bytes are not the canonical encoding');
    }

    const digest = bytesToHex(await sha256(bytes));
    if (wrapped.id !== digest || wrapped.digest_sha256 !== digest) {
        return refuse('id_mismatch', `id and digest_sha256 must both be ${digest}`);
    }

    const key = await keyFor(jwks, wrapped.signature.kid);
    if (!key) return refuse('unknown_kid', `no usable key with kid ${wrapped.signature.kid}`);
    const sig = hexToBytes(wrapped.signature.sig_hex);
    if (!sig || sig.length !== 64 || !(await verifyEd25519(key, sig, bytes))) {
        return refuse('bad_signature', 'the signature does not verify under that key');
    }
    return { ok: true, statement: { id: digest, ...ordered } as BalanceStatement };
}

/** The ledger export a statement names: the `GET /api/me/ledger/export` file, or `?with=ledger`. */
export interface LedgerExportLike {
    body: {
        identity: { did_oc: string; did_ocs?: string[] };
        generated_at?: string;
        /** The block the ledger judged vesting at, when any counted row was in a drop window. */
        vesting?: { chain_tip?: { height: number; hash: string | null } | null };
        ledger: {
            balance_sats: number;
            vested_balance_sats: number;
            maturing_sats: number;
            pending_distributions_sats: number;
            distributable_sats: number;
        };
    } & Record<string, unknown>;
}

/**
 * Whether a verified statement and a ledger export say the same thing: the
 * export's body hashes to `ledger_sha256`; the account, every account merged
 * into it, the time (to the second) and the five figures agree; and when the
 * ledger judged vesting at a block, the statement names that block. Check the
 * export's own rows with `scripts/recompute.mjs`.
 */
export async function statementMatchesLedger(
    statement: BalanceStatement,
    ledgerExport: LedgerExportLike
): Promise<{ ok: true } | { ok: false; mismatches: string[] }> {
    const body = ledgerExport?.body;
    if (!isObject(body) || !isObject(body.ledger) || !isObject(body.identity)) {
        return { ok: false, mismatches: ['body'] };
    }
    const mismatches: string[] = [];
    const hash = bytesToHex(await sha256(new TextEncoder().encode(JSON.stringify(body))));
    if (hash !== statement.ledger_sha256) mismatches.push('ledger_sha256');
    if (body.identity.did_oc !== statement.did_oc) mismatches.push('did_oc');
    const dids = body.identity.did_ocs;
    const sameDids =
        Array.isArray(dids) && JSON.stringify([...dids].sort()) === JSON.stringify(statement.did_ocs);
    if (!sameDids) mismatches.push('did_ocs');
    const at = body.generated_at;
    if (typeof at !== 'string' || `${at.slice(0, 19)}Z` !== statement.as_of) mismatches.push('as_of');
    const judged = isObject(body.vesting) ? body.vesting.chain_tip : null;
    if (isObject(judged)) {
        if (judged.height !== statement.as_of_height) mismatches.push('as_of_height');
        if (judged.hash !== statement.as_of_block) mismatches.push('as_of_block');
    }
    const pairs: [keyof BalanceStatement, keyof LedgerExportLike['body']['ledger']][] = [
        ['balance_sats', 'balance_sats'],
        ['vested_sats', 'vested_balance_sats'],
        ['maturing_sats', 'maturing_sats'],
        ['pending_distributions_sats', 'pending_distributions_sats'],
        ['distributable_sats', 'distributable_sats'],
    ];
    for (const [mine, theirs] of pairs) if (statement[mine] !== body.ledger[theirs]) mismatches.push(mine);
    return mismatches.length ? { ok: false, mismatches } : { ok: true };
}

export const balance = { verifyBalanceStatement, statementMatchesLedger };
