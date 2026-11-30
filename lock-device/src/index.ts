// Device key binding and Nostr directory publication.
// See SPEC.md §3.

import { schnorr } from '@noble/curves/secp256k1';
import {
    generateX25519KeyPair,
    hexDecode,
    hexEncode,
    hkdfSha256,
    randomBytesN,
    sha256Bytes,
    utf8Encode,
} from '@orangecheck/lock-crypto';

export const DEVICE_KIND = 30078;
export const BINDING_VERSION = 'v2';
/** Bind statement version that also signs the device's Nostr inbox pubkey. */
export const BINDING_VERSION_V3 = 'v3';

export interface DeviceKeyPair {
    device_id: string;
    device_pk: string; // 32-byte hex
    device_sk: Uint8Array; // 32 bytes
    created_at: string; // iso8601
}

export function generateDeviceKey(): DeviceKeyPair {
    const kp = generateX25519KeyPair();
    const deviceIdBytes = randomBytesN(16);
    return {
        device_id: hexEncode(deviceIdBytes),
        device_pk: hexEncode(kp.public),
        device_sk: kp.secret,
        created_at: new Date().toISOString(),
    };
}

export function buildBindingStatement(params: {
    address: string;
    device_pk: string;
    device_id: string;
    created_at: string;
    /** The device's Nostr pubkey (deriveNostrKey). Present ⇒ a v3 statement. */
    nostr_pk?: string;
}): string {
    // Exact byte layout per SPEC §3.2. Each line ends with LF; no trailing LF
    // beyond the last field's. Order is fixed.
    const lines = params.nostr_pk
        ? [
              `oc-lock:device-bind:${BINDING_VERSION_V3}`,
              `address: ${params.address}`,
              `device_pk: ${params.device_pk}`,
              `nostr_pk: ${params.nostr_pk}`,
              `device_id: ${params.device_id}`,
              `created_at: ${params.created_at}`,
          ]
        : [
              `oc-lock:device-bind:${BINDING_VERSION}`,
              `address: ${params.address}`,
              `device_pk: ${params.device_pk}`,
              `device_id: ${params.device_id}`,
              `created_at: ${params.created_at}`,
          ];
    return lines.join('\n') + '\n';
}

export function buildRevocationStatement(params: {
    address: string;
    device_id: string;
    revoked_at: string;
}): string {
    const lines = [
        `oc-lock:device-revoke:${BINDING_VERSION}`,
        `address: ${params.address}`,
        `device_id: ${params.device_id}`,
        `revoked_at: ${params.revoked_at}`,
    ];
    return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Nostr event helpers
// ---------------------------------------------------------------------------

export interface NostrEvent {
    id: string;
    pubkey: string;
    created_at: number;
    kind: number;
    tags: string[][];
    content: string;
    sig: string;
}

/**
 * Derive an ephemeral Nostr keypair from a device secret per SPEC §3.4.
 * Returns a 32-byte private key (hex).
 */
export function deriveNostrKey(deviceSk: Uint8Array): { nostrSk: string; nostrPk: string } {
    const sk = hkdfSha256(
        deviceSk,
        utf8Encode('oc-lock/v2/nostr-key'),
        utf8Encode('nostr-sk'),
        32
    );
    const pk = schnorr.getPublicKey(sk);
    return { nostrSk: hexEncode(sk), nostrPk: hexEncode(pk) };
}

/**
 * Build a kind-30078 addressable event announcing a device binding.
 * The caller must supply the BIP-322 signature produced by the user's Bitcoin
 * wallet (we cannot sign BIP-322 in this package — that requires a wallet).
 */
export function buildDeviceEvent(params: {
    address: string;
    device_id: string;
    device_pk: string;
    bindingStatement: string;
    bindingSigBase64: string;
    createdAtUnix?: number;
}): Omit<NostrEvent, 'id' | 'sig' | 'pubkey'> & { pubkey?: undefined } {
    const tags: string[][] = [
        ['d', `oc-lock:device:${params.address}`],
        ['addr', params.address],
        ['device_id', params.device_id],
        ['device_pk', params.device_pk],
        ['alg', 'x25519'],
        ['binding_sig', params.bindingSigBase64],
    ];
    const created_at = params.createdAtUnix ?? Math.floor(Date.now() / 1000);
    return {
        kind: DEVICE_KIND,
        tags,
        content: params.bindingStatement,
        created_at,
    } as unknown as Omit<NostrEvent, 'id' | 'sig' | 'pubkey'> & { pubkey?: undefined };
}

/**
 * Sign a Nostr event with a Schnorr key (derived via deriveNostrKey). Produces
 * the full NostrEvent with id and sig.
 */
export function signNostrEvent(
    event: Omit<NostrEvent, 'id' | 'sig'>,
    nostrSkHex: string
): NostrEvent {
    const id = computeNostrEventId(event);
    const sk = hexDecode(nostrSkHex);
    const sig = schnorr.sign(hexDecode(id), sk);
    return {
        ...event,
        id,
        sig: hexEncode(sig),
    };
}

export function computeNostrEventId(event: Omit<NostrEvent, 'id' | 'sig'>): string {
    // Per NIP-01: id = sha256(utf8(JSON.stringify([0, pubkey, created_at, kind, tags, content]))).
    // The array must be serialized in *exactly* this form with no whitespace.
    const serialized = JSON.stringify([
        0,
        event.pubkey,
        event.created_at,
        event.kind,
        event.tags,
        event.content,
    ]);
    return hexEncode(sha256Bytes(utf8Encode(serialized)));
}

/**
 * Finalize a device event: derive Nostr key from device_sk, attach pubkey,
 * compute id, sign. Returns a fully-signed NIP-01 event ready to publish.
 */
export function finalizeDeviceEvent(params: {
    deviceSk: Uint8Array;
    address: string;
    device_id: string;
    device_pk: string;
    bindingStatement: string;
    bindingSigBase64: string;
    createdAtUnix?: number;
}): NostrEvent {
    const { nostrSk, nostrPk } = deriveNostrKey(params.deviceSk);
    const base = buildDeviceEvent({
        address: params.address,
        device_id: params.device_id,
        device_pk: params.device_pk,
        bindingStatement: params.bindingStatement,
        bindingSigBase64: params.bindingSigBase64,
        createdAtUnix: params.createdAtUnix,
    });
    const withPubkey = { ...base, pubkey: nostrPk } as Omit<NostrEvent, 'id' | 'sig'>;
    return signNostrEvent(withPubkey, nostrSk);
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

export interface ParsedDeviceEvent {
    address: string;
    device_id: string;
    device_pk: string;
    bindingStatement: string;
    bindingSigBase64: string;
    revoked: boolean;
    createdAtUnix: number;
    nostrPubkey: string;
    eventId: string;
    /** 'v3' binds signed the Nostr pubkey; 'v2' binds and revocations did not. */
    bindingVersion: 'v2' | 'v3';
}

export function parseDeviceEvent(event: NostrEvent): ParsedDeviceEvent {
    if (event.kind !== DEVICE_KIND) {
        throw new Error('not a device event (kind mismatch)');
    }
    const tag = (name: string): string | null => {
        for (const t of event.tags) {
            if (t[0] === name && t.length > 1) return t[1] ?? null;
        }
        return null;
    };
    const binding_sig = tag('binding_sig');
    if (!binding_sig) throw new Error('device event has no binding_sig tag');

    // The BIP-322 signature covers `event.content` — the statement — and nothing
    // else. Tags are an index the relay lets anyone write, so a value read from a
    // tag has been authenticated by nobody.
    //
    // Skipping this check was a total confidentiality break, and it needed no key
    // material: republish a victim's device event with their real content and
    // real binding_sig, change only the `device_pk` TAG to your own X25519 key.
    // verifyBip322(content, sig, addr) passes — every signed byte is genuine —
    // and the sender then seals the content key to the attacker's key, because
    // the recipient record was built from the tag. Proven against the published
    // package before this existed.
    //
    // So the statement is the source of truth and a bind's tags must agree with
    // it. A revocation reads nothing from a tag, so it is taken whatever they say
    // (SPEC §3.5): its authority is the address's signature over the statement.
    const signed = parseBindingStatement(event.content);
    if (!signed) {
        throw new Error('device event content is not a v2/v3 bind or revoke statement');
    }
    if (signed.kind === 'bind') {
        const address = tag('addr');
        const device_id = tag('device_id');
        const device_pk = tag('device_pk');
        if (!address || !device_id || !device_pk) {
            throw new Error('device event missing required tags');
        }
        if (signed.address !== address) {
            throw new Error(
                `device event addr tag (${address}) does not match the signed statement (${signed.address})`,
            );
        }
        // SPEC §3.3 / §3.6: the record lives at `oc-lock:device:<addr>` or the
        // per-device `oc-lock:device:<addr>:<device_id>`. Lookups filter on `d`, so a
        // record for one address filed under another's slot must not parse.
        const d = tag('d');
        if (
            d !== `oc-lock:device:${signed.address}` &&
            d !== `oc-lock:device:${signed.address}:${signed.device_id}`
        ) {
            throw new Error(
                `device event d tag (${d}) is not the slot for the signed address (${signed.address})`,
            );
        }
        if (signed.device_id !== device_id) {
            throw new Error(
                `device event device_id tag (${device_id}) does not match the signed statement (${signed.device_id})`,
            );
        }
        if (signed.device_pk !== device_pk) {
            throw new Error(
                `device event device_pk tag does not match the signed statement — ` +
                    `tag says ${device_pk}, the signature covers ${signed.device_pk}`,
            );
        }
        // A v3 statement names the one Nostr key allowed to carry it.
        if (signed.nostr_pk !== null && signed.nostr_pk !== event.pubkey) {
            throw new Error(
                `device event pubkey (${event.pubkey}) does not match the signed nostr_pk (${signed.nostr_pk})`,
            );
        }
    }

    return {
        address: signed.address,
        device_id: signed.device_id,
        // Take the key from the SIGNED bytes, never the tag.
        device_pk: signed.kind === 'bind' ? signed.device_pk : 'revoked',
        bindingStatement: event.content,
        bindingSigBase64: binding_sig,
        revoked: signed.kind === 'revoke',
        createdAtUnix: event.created_at,
        nostrPubkey: event.pubkey,
        eventId: event.id,
        bindingVersion: signed.kind === 'bind' && signed.nostr_pk !== null ? 'v3' : 'v2',
    };
}

/**
 * Read back the fields the signature actually commits to. Returns null for
 * anything that is not a well-formed v2/v3 bind or v2 revoke statement, which the caller
 * treats as an unusable record.
 */
function parseBindingStatement(
    content: string,
):
    | {
          kind: 'bind';
          address: string;
          device_pk: string;
          device_id: string;
          nostr_pk: string | null;
      }
    | { kind: 'revoke'; address: string; device_id: string }
    | null {
    const lines = content.split('\n');
    const header = lines[0];
    const field = (name: string): string | null => {
        const prefix = `${name}: `;
        for (const l of lines.slice(1)) {
            if (l.startsWith(prefix)) return l.slice(prefix.length);
        }
        return null;
    };
    const address = field('address');
    const device_id = field('device_id');
    if (!address || !device_id) return null;

    if (header === `oc-lock:device-bind:${BINDING_VERSION}`) {
        const device_pk = field('device_pk');
        if (!device_pk) return null;
        return { kind: 'bind', address, device_pk, device_id, nostr_pk: null };
    }
    if (header === `oc-lock:device-bind:${BINDING_VERSION_V3}`) {
        const device_pk = field('device_pk');
        const nostr_pk = field('nostr_pk');
        if (!device_pk || !nostr_pk || !/^[0-9a-f]{64}$/.test(nostr_pk)) return null;
        return { kind: 'bind', address, device_pk, device_id, nostr_pk };
    }
    if (header === `oc-lock:device-revoke:${BINDING_VERSION}`) {
        return { kind: 'revoke', address, device_id };
    }
    return null;
}

export { authorizedDevices, V2_INBOX_SUNSET } from './authorize.js';
export type { AuthorizeOptions } from './authorize.js';
export {
    DEFAULT_BIND_SKEW_MS,
    liveDevices,
    liveDevicesWithKeyHolder,
    pendingDevices,
    revokedAtFor,
    signedTime,
} from './live.js';
export type { KeyHolderLive, KeyHolderLiveOptions, LiveOptions } from './live.js';
export type { KeyHolderCheck, KeyHolderEvidence, KeyHolderJudge, KeyHolderVerdict } from './key-holder.js';
export { bindingSigTexts, boundNostrKeys, signedBindingText, verifyDeviceRecords, verifyNostrEvent } from './verify.js';
export type { VerifyDeviceRecordsOptions } from './verify.js';
