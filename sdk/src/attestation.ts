/**
 * Attestation Manager
 *
 * High-level API for creating, publishing, and discovering OrangeCheck attestations
 */

import type { AttestationEnvelope, IdentityBinding, NostrEvent, Scheme } from './types';

import { createAttestationEnvelope } from './canonical';
import {
    collectSignedEnvelopes,
    createAttestationEvent,
    DEFAULT_RELAYS,
    publishToRelays,
    readByAddress,
    readByAttestationId,
    readByIdentity,
    type SubjectRead,
    type SubjectReadState,
    subjectReadComplete,
    verifyAttestationEnvelope,
} from './nostr';
import { isNip07Available, signNostrEvent } from './nostr-crypto';
import { createLogger } from './utils/logger';
import { signatureIsValid } from './verify';

const log = createLogger('ocp/attestation');

/**
 * Options for creating an attestation
 */
export interface CreateAttestationOptions {
    /** Canonical message */
    message: string;
    /** BIP-322 or legacy signature */
    signature: string;
    /** Signature scheme used */
    scheme: Scheme;
    /** Bitcoin address */
    address: string;
    /** Optional identity bindings */
    identities?: IdentityBinding[];
    /** Optional extension key-value pairs */
    extensions?: Record<string, string | undefined>;
}

/**
 * Options for publishing an attestation to Nostr
 */
export interface PublishAttestationOptions {
    /** Attestation envelope to publish */
    envelope: AttestationEnvelope;
    /** Nostr public key (npub or hex) for signing the event */
    npub: string;
    /** Optional relay URLs (defaults to DEFAULT_RELAYS) */
    relays?: string[];
}

/**
 * Options for discovering attestations
 */
export interface DiscoverAttestationOptions {
    /** Search by attestation ID */
    attestationId?: string;
    /** Search by Bitcoin address */
    address?: string;
    /** Search by identity binding */
    identity?: { protocol: string; identifier: string };
    /** Optional relay URLs to query */
    relays?: string[];
}

/**
 * Result of publishing an attestation
 */
export interface PublishResult {
    /** Relays that successfully received the event */
    success: string[];
    /** Relays that failed to receive the event */
    failed: string[];
}

/**
 * Custom error for attestation operations
 */
export class AttestationError extends Error {
    constructor(
        message: string,
        public readonly code?: string
    ) {
        super(message);
        this.name = 'AttestationError';
    }
}

/**
 * Create an attestation envelope from a signed message
 *
 * @param options - Attestation creation options
 * @returns Attestation envelope ready for publishing
 * @throws {AttestationError} If envelope integrity check fails
 *
 * @example
 * ```typescript
 * const envelope = await createAttestation({
 *   message: canonicalMessage,
 *   signature: 'AkcwRAIg...',
 *   scheme: 'bip322',
 *   address: 'bc1q...',
 *   identities: [{ protocol: 'nostr', identifier: 'npub1...' }],
 * });
 * ```
 */
export async function createAttestation(
    options: CreateAttestationOptions
): Promise<AttestationEnvelope> {
    const { message, signature, scheme, address, identities = [], extensions = {} } = options;

    log.info({ address, identityCount: identities.length }, 'Creating attestation');

    const envelope = await createAttestationEnvelope(
        message,
        signature,
        scheme,
        address,
        identities,
        extensions
    );

    // Verify envelope integrity
    const isValid = await verifyAttestationEnvelope(envelope);
    if (!isValid) {
        throw new AttestationError(
            'Attestation envelope integrity check failed',
            'INTEGRITY_CHECK_FAILED'
        );
    }

    log.info({ attestationId: envelope.attestation_id }, 'Attestation created successfully');

    return envelope;
}

/**
 * Publish an attestation to Nostr relays
 *
 * Uses NIP-07 if available, falls back to ephemeral key for demo
 *
 * @param options - Publishing options
 * @returns Object with successful and failed relay URLs
 * @throws {AttestationError} If signing fails
 *
 * @example
 * ```typescript
 * const result = await publishAttestation({
 *   envelope,
 *   npub: 'npub1...',
 *   relays: ['wss://nos.lol', 'wss://relay.ochk.io'],
 * });
 * console.log('Published to:', result.success);
 * ```
 */
export async function publishAttestation(
    options: PublishAttestationOptions
): Promise<PublishResult> {
    const { envelope, npub, relays = DEFAULT_RELAYS } = options;

    log.info(
        { attestationId: envelope.attestation_id, relayCount: relays.length },
        'Publishing attestation'
    );

    // Create unsigned event
    const unsignedEvent = createAttestationEvent(envelope, npub);

    // Nostr publishing requires a valid schnorr signature. Only NIP-07
    // (window.nostr) is supported. If no signer is present we refuse to
    // publish rather than emit an invalid-sig event that every relay will
    // silently reject — which would make the caller think it had succeeded.
    if (!isNip07Available()) {
        log.warn('NIP-07 unavailable — skipping Nostr publish');
        throw new Error(
            'nostr_signer_unavailable: install a NIP-07 extension (e.g. nos2x, Alby) to publish'
        );
    }

    log.info('Using NIP-07 to sign event');
    const signedEvent = await signNostrEvent(unsignedEvent);
    if (!signedEvent) {
        throw new Error('nostr_signing_failed: NIP-07 extension rejected or errored');
    }

    const result = await publishToRelays(signedEvent, relays);

    log.info(
        {
            attestationId: envelope.attestation_id,
            successCount: result.success.length,
            failedCount: result.failed.length,
        },
        'Publishing complete'
    );

    return result;
}

/**
 * An event's index tags are unsigned, so a relay hit proves nothing until they
 * agree with the envelope. Requiring the `t` address tag also keeps every
 * attestation findable by address, which check()'s shared-stake audit relies on.
 */
function eventIndexesEnvelope(event: NostrEvent, envelope: AttestationEnvelope): boolean {
    const d = event.tags.find((t) => t[0] === 'd')?.[1];
    const id = envelope.attestation_id;
    if (d !== id && d !== `orangecheck:${id}`) return false;
    return event.tags.some((t) => t[0] === 't' && t[1] === envelope.address);
}

/**
 * Every relay holding an attestation returns it. One envelope per id, its
 * fields read from the signed message, and only where the relay's index tags
 * agree with it.
 */
export function envelopesFromEvents(events: NostrEvent[]): Promise<AttestationEnvelope[]> {
    return collectSignedEnvelopes(events, (event, envelope) => {
        if (eventIndexesEnvelope(event, envelope)) return true;
        log.warn({ eventId: event.id }, 'Skipping event whose index tags disagree with its envelope');
        return false;
    });
}

/**
 * What readAttestations found, and whether that is the whole answer.
 */
export interface AttestationsRead {
    /**
     * What discoverAttestations returns: one envelope per id whose id is the
     * hash of its message, its fields read from that message. Where copies of
     * an id disagree, the one whose signature verifies; a lone copy's signature
     * is not checked, so call check() or verifyAttestationById before acting on one.
     */
    attestations: AttestationEnvelope[];
    /**
     * null when the list is a finished answer. 'attestation_unread' when it is
     * not: fewer than the read floor of relays finished with a short page, or
     * one was cut off (subjectReadComplete). An empty list beside it is not
     * "none", and a non-empty one may be missing copies, newer ones included.
     * By id, an envelope of that id whose signature verifies is a finished
     * answer: the id is the hash of the one message. Copies that fail it are not.
     * The same reason check() answers, so unreadReason decodes both.
     */
    unread: 'attestation_unread' | null;
    /** How each relay's read ended. */
    relays: { relay: string; state: SubjectReadState }[];
}

async function readEnvelopes(
    options: DiscoverAttestationOptions
): Promise<{ read: SubjectRead; attestations: AttestationEnvelope[] }> {
    const { attestationId, address, identity, relays = DEFAULT_RELAYS } = options;

    let read: SubjectRead;

    if (attestationId) {
        log.info({ attestationId }, 'Discovering by attestation ID');
        read = await readByAttestationId(attestationId, relays);
    } else if (address) {
        log.info({ address }, 'Discovering by Bitcoin address');
        read = await readByAddress(address, relays);
    } else if (identity) {
        log.info({ identity }, 'Discovering by identity');
        read = await readByIdentity(identity.protocol, identity.identifier, relays);
    } else {
        throw new Error('Must provide attestationId, address, or identity');
    }

    const attestations = await envelopesFromEvents(read.events);

    log.info({ eventCount: read.events.length, validCount: attestations.length }, 'Discovery complete');

    return { read, attestations };
}

/**
 * Discover attestations from Nostr relays, and say whether the relays finished
 * the read. Read `unread` before taking an empty list as "none", or a list as
 * every attestation there is.
 */
export async function readAttestations(options: DiscoverAttestationOptions): Promise<AttestationsRead> {
    const { read, attestations } = await readEnvelopes(options);
    const id = options.attestationId;
    let finished = subjectReadComplete(read);
    if (!finished && id) {
        for (const e of attestations) {
            if (e.attestation_id !== id) continue;
            if (await signatureIsValid({ addr: e.address, msg: e.message, sig: e.signature, scheme: e.scheme })) {
                finished = true;
                break;
            }
        }
    }
    return { attestations, unread: finished ? null : 'attestation_unread', relays: read.relays };
}

/**
 * Discover attestations from Nostr relays. An empty list may be a read that did
 * not finish; readAttestations tells.
 */
export async function discoverAttestations(
    options: DiscoverAttestationOptions
): Promise<AttestationEnvelope[]> {
    return (await readEnvelopes(options)).attestations;
}

/**
 * Fetch an attestation from Nostr and verify it: its id is the hash of its
 * message, and its signature verifies for the address the message names
 * (BIP-322 or legacy, no chain lookup). Null when no copy's signature
 * verifies. The id and index tags alone prove nothing about who signed:
 * anyone can publish a message naming any address beside a junk signature.
 * No key-holder judge is asked (SPEC §7.1 step 4): pass the envelope to
 * verify() with a `keyHolder` for that.
 */
export async function verifyAttestationById(
    attestationId: string,
    relays: string[] = DEFAULT_RELAYS
): Promise<AttestationEnvelope | null> {
    log.info({ attestationId }, 'Verifying attestation by ID');

    const envelopes = await discoverAttestations({ attestationId, relays });

    if (envelopes.length === 0) {
        log.warn({ attestationId }, 'Attestation not found on any relay');
        return null;
    }

    for (const e of envelopes) {
        const valid = await signatureIsValid({
            addr: e.address,
            msg: e.message,
            sig: e.signature,
            scheme: e.scheme,
        });
        if (valid) return e;
    }
    log.warn({ attestationId }, 'Attestation found, but its signature does not verify');
    return null;
}

/**
 * Get all attestations for a Bitcoin address. An empty list may be a read that
 * did not finish; readAttestations tells.
 */
export async function getAttestationsForAddress(
    address: string,
    relays: string[] = DEFAULT_RELAYS
): Promise<AttestationEnvelope[]> {
    log.info({ address }, 'Getting all attestations for address');
    return discoverAttestations({ address, relays });
}

/**
 * Get all attestations for an identity. An empty list may be a read that did
 * not finish; readAttestations tells.
 */
export async function getAttestationsForIdentity(
    protocol: string,
    identifier: string,
    relays: string[] = DEFAULT_RELAYS
): Promise<AttestationEnvelope[]> {
    log.info({ protocol, identifier }, 'Getting all attestations for identity');
    return discoverAttestations({ identity: { protocol, identifier }, relays });
}

/**
 * Format identities for display as a comma-separated `protocol:identifier` list.
 * Same wire format the canonical message uses.
 */
export function formatIdentitiesForDisplay(identities: IdentityBinding[]): string {
    return identities.map((id) => `${id.protocol}:${id.identifier}`).join(', ');
}

/**
 * Build the canonical shareable URL for an attestation. Matches the live
 * `/attest/[id]` route on attest.ochk.io. Pass a different `baseUrl` for forks /
 * self-hosted verifiers.
 */
export function getVerificationUrl(
    attestationId: string,
    baseUrl = 'https://attest.ochk.io'
): string {
    return `${baseUrl}/attest/${attestationId}`;
}

/**
 * Reverse of `getVerificationUrl` — pull an attestation id back out of a
 * `/attest/<id>` or legacy `/verify?id=<id>` URL. Returns `null` if the URL
 * shape doesn't match.
 */
export function extractAttestationIdFromUrl(url: string): string | null {
    try {
        const u = new URL(url);
        // New canonical form: /attest/<id>
        const m = u.pathname.match(/^\/attest\/([0-9a-f]{64})\/?$/i);
        if (m) return m[1]!.toLowerCase();
        // Legacy form: /verify?id=<id>
        const q = u.searchParams.get('id');
        if (q && /^[0-9a-f]{64}$/i.test(q)) return q.toLowerCase();
        return null;
    } catch {
        return null;
    }
}
