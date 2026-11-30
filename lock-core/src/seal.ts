// Seal and unseal OC Lock envelopes. See SPEC.md §4.

import {
    aesGcmDecrypt,
    aesGcmEncrypt,
    b64urlDecode,
    b64urlEncode,
    generateX25519KeyPair,
    hexDecode,
    hexEncode,
    hkdfSha256,
    randomBytesN,
    sha256Bytes,
    utf8Encode,
    x25519Shared,
    zeroize,
} from '@orangecheck/lock-crypto';

import { canonicalBytes, canonicalize, type JsonValue } from './canonical.js';
import { judgeKeyHolder } from './key-holder.js';
import {
    ENVELOPE_VERSION,
    REVOKED_DEVICE_PK,
    type EnvelopeAlg,
    type EnvelopeKind,
    type EnvelopeRecipient,
    type LockEnvelope,
    type SealInput,
    type UnsealInput,
    type UnsealResult,
} from './types.js';

const DEFAULT_ALG: EnvelopeAlg = {
    kem: 'x25519',
    aead: 'aes-256-gcm',
    kdf: 'hkdf-sha256',
};

function envelopeToJson(env: LockEnvelope): JsonValue {
    return env as unknown as JsonValue;
}

/**
 * Compute the draft envelope id used as AAD during AEAD operations: SHA-256 of
 * the canonical envelope with `id`, `ciphertext`, `sig.value` and each
 * `recipients[*].wrapped_key` set to `""` (SPEC §4.2 step 3, §5). The AEAD
 * takes these 32 bytes as they are, not their hex.
 */
function computeDraftId(env: LockEnvelope): Uint8Array {
    const clone: LockEnvelope = {
        ...env,
        id: '',
        ciphertext: '',
        sig: { alg: 'bip322', pubkey: env.from.address, value: '' },
        recipients: env.recipients.map((r) => ({ ...r, wrapped_key: '' })),
    };
    const bytes = canonicalBytes(envelopeToJson(clone));
    return sha256Bytes(bytes);
}

/**
 * Compute the final envelope id: SHA-256 of the canonical envelope with
 * `sig.value` stripped to empty. The `id` field itself is excluded from the
 * hash input (we set it to empty before hashing). This is the id `unseal`
 * checks and the sender's BIP-322 signature covers, so a reader holding a
 * kept envelope can check its content still matches the id it signed.
 */
export function computeEnvelopeId(env: LockEnvelope): Uint8Array {
    const clone: LockEnvelope = {
        ...env,
        id: '',
        sig: { alg: env.sig.alg, pubkey: env.sig.pubkey, value: '' },
    };
    const bytes = canonicalBytes(envelopeToJson(clone));
    return sha256Bytes(bytes);
}

export async function seal(input: SealInput): Promise<LockEnvelope> {
    // An envelope with zero recipients is unreadable by anyone — the
    // content key is only wrapped per-recipient, so the caller would
    // produce a silently-unusable ciphertext. Reject upfront with a
    // clear error rather than emitting junk.
    if (!input.recipients || input.recipients.length === 0) {
        throw new LockError(
            'E_NO_RECIPIENTS',
            'seal() requires at least one recipient'
        );
    }
    const kind: EnvelopeKind = input.kind ?? (input.payment ? 'payment' : 'identity');
    const now = new Date().toISOString();
    const nonce_ct = randomBytesN(12);

    const content_key = randomBytesN(32);

    // Build recipients with wrapped keys.
    const recipients: EnvelopeRecipient[] = [];
    for (const r of input.recipients) {
        // SPEC §3.5 (2.1.0): a revocation is a record with `device_pk` set to
        // the literal "revoked", and "conforming senders MUST seal only to live
        // binds"; with none live for an address, the sender reports E_REVOKED.
        // Which binds are live is the caller's job (lock-device liveDevices);
        // this refuses a recipient that is itself the revocation record.
        //
        // This already failed, but only by accident: "revoked" is not valid hex,
        // so hexDecode below threw `hex string must have even length` — a plain
        // Error with no code, indistinguishable from a malformed record, and a
        // security property that existed solely because an unrelated helper
        // happened to be strict. Making it explicit so the guarantee is stated
        // and tested rather than emergent.
        if (r.device_pk === REVOKED_DEVICE_PK) {
            throw makeError(
                'E_REVOKED',
                `device ${r.device_id} (${r.address}) is revoked — refusing to encrypt to it`
            );
        }
        const device_pk_bytes = hexDecode(r.device_pk);
        const ephemeral = generateX25519KeyPair();
        const shared = x25519Shared(ephemeral.secret, device_pk_bytes);
        const kek = hkdfSha256(
            shared,
            nonce_ct,
            utf8Encode('oc-lock/v2/kek:' + r.device_id),
            32
        );
        const nonce_kek = randomBytesN(12);
        const wrapped = aesGcmEncrypt(kek, nonce_kek, content_key, utf8Encode(r.device_id));
        zeroize(ephemeral.secret);
        zeroize(shared);
        zeroize(kek);
        recipients.push({
            address: r.address,
            device_id: r.device_id,
            device_pk: r.device_pk,
            eph_pk: hexEncode(ephemeral.public),
            wrapped_key: b64urlEncode(wrapped),
            nonce_kek: hexEncode(nonce_kek),
        });
    }

    // Draft envelope (id, sig, ciphertext empty) for AAD computation.
    const draftEnv: LockEnvelope = {
        v: ENVELOPE_VERSION,
        kind,
        id: '',
        alg: DEFAULT_ALG,
        from: {
            address: input.sender.address,
            ...(input.sender.attestation_id
                ? { attestation_id: input.sender.attestation_id }
                : {}),
        },
        recipients,
        ciphertext: '',
        nonce_ct: hexEncode(nonce_ct),
        ...(input.hint !== undefined ? { hint: input.hint } : {}),
        created_at: now,
        expires_at: input.expiresAt ? input.expiresAt.toISOString() : null,
        payment: input.payment ?? null,
        sig: { alg: 'bip322', pubkey: input.sender.address, value: '' },
    };

    const draftId = computeDraftId(draftEnv);
    const ciphertext = aesGcmEncrypt(content_key, nonce_ct, input.payload, draftId);
    zeroize(content_key);

    const withCt: LockEnvelope = { ...draftEnv, ciphertext: b64urlEncode(ciphertext) };
    const envelopeIdBytes = computeEnvelopeId(withCt);
    const envelopeId = hexEncode(envelopeIdBytes);

    const signatureB64 = await input.sender.signMessage(envelopeId);

    return {
        ...withCt,
        id: envelopeId,
        sig: { alg: 'bip322', pubkey: input.sender.address, value: signatureB64 },
    };
}

export async function unseal(input: UnsealInput): Promise<UnsealResult> {
    // A keyHolder that is not a function is the caller's mistake, never a verdict on the envelope.
    if (input.keyHolder !== undefined && typeof input.keyHolder !== 'function') {
        throw new TypeError('unseal: keyHolder must be a function');
    }
    const env = input.envelope;

    // Version, FIRST — SPEC §9: "Clients MUST reject envelopes whose `v` they
    // do not support."
    //
    // Before this, unseal read every other field of an envelope whose version
    // it had never checked. `id` canonicalizes `v` and the signature covers
    // `id`, so nobody could re-label an existing envelope — but a v3 envelope
    // minted by a v3 sender was accepted and decrypted under v2 rules, which is
    // exactly the semantic confusion the MUST exists to stop. pledge-core,
    // stamp-core and agent-core all gate this; lock-core was the outlier.
    //
    // Checked before expiry and before the id recompute: you cannot meaningfully
    // interpret ANY field of an envelope whose format you do not know.
    if (env.v !== ENVELOPE_VERSION) {
        throw makeError(
            'E_UNSUPPORTED_VERSION',
            `envelope v=${env.v} not supported by this implementation (expects ${ENVELOPE_VERSION})`
        );
    }

    // Expiry.
    if (env.expires_at) {
        const now = input.now ? input.now() : new Date();
        if (now.getTime() > new Date(env.expires_at).getTime()) {
            throw makeError('E_EXPIRED', 'envelope is expired');
        }
    }

    // Recompute envelope id.
    const idBytes = computeEnvelopeId(env);
    const idHex = hexEncode(idBytes);
    if (idHex !== env.id) {
        throw makeError('E_BAD_SIG', 'envelope id mismatch');
    }

    // SPEC §4.3 step 2: the signature is verified against `sig.pubkey`, and it
    // is `from.address` that §7.1 says it authenticates, so the two must name
    // the same address, or a valid signature by one address vouches for another.
    // Every time, an empty signature included: seal() always writes the sender's
    // address into both, so a mismatch is an envelope made some other way.
    if (env.sig.pubkey !== env.from.address) {
        throw makeError(
            'E_BAD_SIG',
            `sig.pubkey (${env.sig.pubkey}) does not match from.address (${env.from.address})`
        );
    }

    // Verify sender signature unless caller opts out (self-seal).
    let verified = false;
    if (!input.skipSenderVerification) {
        if (!input.verifyBip322) {
            throw makeError('E_BAD_SIG', 'no bip322 verifier supplied');
        }
        const ok = await input.verifyBip322(env.id, env.sig.value, env.sig.pubkey);
        if (!ok) throw makeError('E_BAD_SIG', 'sender signature did not verify');
        verified = true;
    }

    // Find our recipient entry.
    const mine = env.recipients.find((r) => r.device_id === input.device.device_id);
    if (!mine) throw makeError('E_NOT_ADDRESSED', 'no matching device_id in recipients');

    // Unwrap content key.
    const draftId = computeDraftId({ ...env, id: env.id });
    const eph_pk = hexDecode(mine.eph_pk);
    const shared = x25519Shared(input.device.secretKey, eph_pk);
    const nonce_ct = hexDecode(env.nonce_ct);
    const kek = hkdfSha256(
        shared,
        nonce_ct,
        utf8Encode('oc-lock/v2/kek:' + mine.device_id),
        32
    );
    const nonce_kek = hexDecode(mine.nonce_kek);
    const wrapped = b64urlDecode(mine.wrapped_key);

    let content_key: Uint8Array;
    try {
        content_key = aesGcmDecrypt(kek, nonce_kek, wrapped, utf8Encode(mine.device_id));
    } catch (e) {
        throw makeError('E_BAD_TAG', 'wrapped key failed to decrypt');
    } finally {
        zeroize(shared);
        zeroize(kek);
    }

    // Decrypt ciphertext.
    const ciphertext = b64urlDecode(env.ciphertext);
    let payload: Uint8Array;
    try {
        payload = aesGcmDecrypt(content_key, nonce_ct, ciphertext, draftId);
    } catch (e) {
        zeroize(content_key);
        throw makeError('E_BAD_TAG', 'ciphertext failed to decrypt');
    }
    zeroize(content_key);

    // SPEC §4.3 step 2 (2.7.0), judged once it opens: a refused or unread sender opens unauthenticated.
    let keyHolder: UnsealResult['keyHolder'] = { status: 'unchecked' };
    if (verified && input.keyHolder) keyHolder = await judgeKeyHolder(input.keyHolder, env.sig.pubkey, {});
    const authenticated = verified && (keyHolder.status === 'unchecked' || keyHolder.status === 'accepted');

    return {
        payload,
        envelopeId: env.id,
        sender: env.from,
        authenticated,
        keyHolder,
        matchedDeviceId: mine.device_id,
    };
}

export class LockError extends Error {
    code: string;
    constructor(code: string, message: string) {
        super(message);
        this.code = code;
        this.name = 'LockError';
    }
}

function makeError(code: string, message: string): LockError {
    return new LockError(code, message);
}

export { canonicalize, canonicalBytes };
