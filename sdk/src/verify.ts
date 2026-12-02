/**
 * OrangeCheck Protocol Verification
 *
 * Core verification logic for BIP-322 and legacy signatures,
 * UTXO analysis, and reputation metrics computation
 */

import type { ScoringAlgorithm } from './scoring';
import type {
    IdentityBinding,
    Metrics,
    Network,
    Scheme,
    StatusCode,
    VerifyInput,
    VerifyOptions,
    VerifyOutcome,
} from './types';

import {
    generateAttestationId,
    isCanonicalAttestation,
    messageFields,
    onNetwork,
    parseIdentities,
    readBondExtension,
    readMessageValue,
    selectedNetwork,
} from './canonical';
import { judgeKeyHolder } from './key-holder';
import { checkVerifyOptions } from './options';
import { computeAllScores, computeScore } from './scoring';
import { createLogger } from './utils/logger';
import { signatureScheme, signsText, toBase64Maybe } from './utils/signature';
import { ISSUED_AHEAD_MS, rfc3339Ms } from './utils/time';

const log = createLogger('ocp/verify');

/**
 * Scoring function per OCP v0 specification (SPEC.md §6)
 * Formula: score = round( ln(1 + sats_bonded) * (1 + days_unspent / 30), 2 )
 *
 * This produces an unbounded score that combines both sats and time.
 * Typical ranges:
 * - 10k sats, 30 days ≈ 18
 * - 100k sats, 90 days ≈ 46
 * - 1M sats, 365 days ≈ 182
 * - 100M sats, 365 days ≈ 243
 */
/**
 * Export scoring functions for use in other modules
 */
export { computeScore, computeAllScores, type ScoringAlgorithm };

/**
 * Input for signature verification
 */
interface SignatureVerifyInput {
    /** Bitcoin address */
    addr: string;
    /** Message to verify */
    msg: string;
    /** Signature (hex or base64) */
    sig: string;
    /** @deprecated Ignored: the signature's own bytes decide the scheme. */
    scheme?: Scheme;
}

/**
 * Verify a signature and name the scheme that verified it. The scheme comes
 * from the signature's bytes (see `signatureScheme`), never from the address
 * or a caller's hint, so a valid BIP-137 signature verifies on every address
 * it can stand for, whatever its recovery id. It may cover `msg` without its
 * final LF (SPEC §4.1).
 */
async function verifySignature({ addr, msg, sig }: SignatureVerifyInput): Promise<StatusCode> {
    const sigBase64 = toBase64Maybe(sig);
    const scheme = signatureScheme(sigBase64);
    if (!scheme) return 'sig_unsupported_script';

    const ok = signsText(addr, msg, sigBase64);
    log.info({ addr, ok, scheme, msgLength: msg.length }, 'Signature verification result');
    if (!ok) return 'sig_invalid';
    return scheme === 'legacy' ? 'sig_ok_legacy' : 'sig_ok_bip322';
}

/**
 * True when `msg` is an attestation in canonical form (SPEC §7.1 step 1) and
 * `sig` is a valid signature by `addr` over it, or over it without its final LF
 * (SPEC §4.1); no chain lookup. The caller passes the canonical text: any other
 * message is false, whatever it signs. No key-holder judge is asked (SPEC §7.1
 * step 4): verify() with a `keyHolder` asks one.
 */
export async function signatureIsValid(input: SignatureVerifyInput): Promise<boolean> {
    try {
        if (!isCanonicalAttestation(input.msg)) return false;
        const code = await verifySignature(input);
        return code === 'sig_ok_bip322' || code === 'sig_ok_legacy';
    } catch {
        return false;
    }
}

// Canonical message parsing per SPEC + our builder (lowercase keys, extensions)
export function parseCanonicalMessage(msg: string) {
    // Each value as written, from the first ": " on its line (SPEC §2.2): values can hold colons.
    const getVal = (key: string) => readMessageValue(msg, key);

    const address = getVal('address') || '';
    const identitiesStr = getVal('identities') || '';
    const issued_at = getVal('issued_at') || '';
    // Present but empty is kept as '', so a reader can refuse it rather than skip it.
    const expires = getVal('expires');

    // Parse identities
    let identities: IdentityBinding[] = [];
    try {
        identities = parseIdentities(identitiesStr);
    } catch (err) {
        log.warn({ identitiesStr, error: err }, 'Failed to parse identities field');
    }

    // Extensions: collect all key: value pairs excluding core known keys
    const coreKeys = new Set([
        'orangecheck',
        'identities',
        'address',
        'purpose',
        'nonce',
        'issued_at',
        'ack',
    ]);
    const extensions: Record<string, string> = {};
    // A key signed twice has two meanings, and readers could pick either one.
    const keys = new Set<string>();
    const repeated: string[] = [];
    for (const [key, val] of messageFields(msg)) {
        if (keys.has(key)) repeated.push(key);
        keys.add(key);
        if (!coreKeys.has(key) && val) extensions[key] = val;
    }

    const network = selectedNetwork(extensions['network']);

    // Parse bond extension if present (integer satoshis, SPEC §2.2)
    const bondStr = extensions['bond'];
    const bond = bondStr ? readBondExtension(bondStr) : undefined;

    return {
        core: { address, identities, issued_at },
        expires,
        repeated,
        network,
        extensions,
        bond: bond !== undefined && bond !== null && bond > 0 ? bond : undefined,
        bondMalformed: bond === null,
    };
}

/**
 * UTXO type from Esplora API
 */
interface EsploraUtxo {
    /** Transaction ID */
    txid: string;
    /** Output index */
    vout: number;
    /** Value in satoshis */
    value: number;
    /** Confirmation status */
    status: {
        /** Whether UTXO is confirmed */
        confirmed: boolean;
        /** Block height (if confirmed) */
        block_height?: number;
        /** Block timestamp (if confirmed) */
        block_time?: number;
    };
}

/**
 * Fetch UTXOs for an address from Esplora API
 *
 * Tries multiple endpoints in order with automatic fallback
 *
 * @param address - Bitcoin address
 * @param network - Bitcoin network
 * @param opts - Optional custom Esplora endpoints
 * @returns Array of UTXOs
 * @throws {Error} If all endpoints fail
 */
async function getAddressUtxos(
    address: string,
    network: Network,
    opts?: {
        esploraMainnetBase?: string;
        esploraSignetBase?: string;
        esploraTestnetBase?: string;
    }
): Promise<EsploraUtxo[]> {
    // Define primary and fallback endpoints
    const endpoints =
        network === 'signet'
            ? [
                  opts?.esploraSignetBase || 'https://mempool.space/signet/api',
                  'https://blockstream.info/signet/api',
              ]
            : network === 'testnet'
              ? [
                    opts?.esploraTestnetBase || 'https://mempool.space/testnet/api',
                    'https://blockstream.info/testnet/api',
                ]
              : [
                    opts?.esploraMainnetBase || 'https://mempool.space/api',
                    'https://blockstream.info/api',
                ];

    let lastError: Error | null = null;
    // What each endpoint that gave no list said, decided across all of them below.
    let capped = false;
    let refusedStatus: number | null = null;

    // Try each endpoint in order. Per-endpoint timeout kept tight (5s) so
    // a slow upstream doesn't stack against the next one; callers who want
    // a hard overall deadline should wrap this call with their own timeout.
    for (const base of endpoints) {
        try {
            const url = `${base}/address/${address}/utxo`;
            log.debug({ url, network }, 'Fetching UTXOs');

            const resp = await fetch(url, {
                method: 'GET',
                headers: { Accept: 'application/json' },
                signal: AbortSignal.timeout(5000),
            });

            // A 4xx other than 429 is the endpoint answering about this address, not an
            // outage: the ~500-UTXO cap (electrs' "Too many unspent ...", a 400), or a
            // refusal (a 403, a WAF block, a 404 from a moved endpoint). The address was
            // checked before any read, so neither is our own bad input.
            if (resp.status >= 400 && resp.status < 500 && resp.status !== 429) {
                const body = resp.status === 400 ? await resp.text().catch(() => '') : '';
                if (/too many unspent/i.test(body.slice(0, 512))) capped = true;
                else refusedStatus ??= resp.status;
                lastError = new Error(`HTTP ${resp.status}`);
                log.warn({ base, status: resp.status, network }, 'Esplora endpoint refused the UTXO lookup');
                continue;
            }
            if (!resp.ok) {
                throw new Error(`HTTP ${resp.status}`);
            }

            const data = await resp.json();

            // Validate response structure
            if (!Array.isArray(data)) {
                throw new Error('Invalid response: expected array');
            }

            // Validate each UTXO has required fields
            for (const utxo of data) {
                if (
                    typeof utxo.value !== 'number' ||
                    typeof utxo.status !== 'object' ||
                    typeof utxo.status.confirmed !== 'boolean' ||
                    typeof utxo.txid !== 'string' ||
                    typeof utxo.vout !== 'number'
                ) {
                    throw new Error('Invalid UTXO structure');
                }
            }

            log.info({ base, count: data.length, network }, 'UTXOs fetched successfully');
            return data as EsploraUtxo[];
        } catch (err) {
            lastError = err instanceof Error ? err : new Error(String(err));
            log.warn(
                { base, error: lastError.message, network },
                'Esplora endpoint failed, trying next'
            );
        }
    }

    // All endpoints failed. A cap or a refusal outranks an outage elsewhere: either
    // can be had at will (the cap by filling an address with dust), so neither may
    // ever be read as the outage a caller's failOpen covers.
    log.error({ endpoints, error: lastError?.message, network }, 'All Esplora endpoints failed');
    const reason = capped ? 'utxo_cap_unread' : refusedStatus !== null ? 'provider_refused_unread' : 'chain_unread';
    throw new UtxoReadError(reason, `esplora_all_failed: ${lastError?.message || 'unknown'}`, refusedStatus);
}

/**
 * No endpoint listed an address's coins. Unread, never a verdict about them:
 * `chain_unread` when none answered (429, 5xx, timeout, network, a body that
 * does not parse), `utxo_cap_unread` when one said the address holds more
 * coins than it lists, `provider_refused_unread` when one refused the lookup.
 */
class UtxoReadError extends Error {
    constructor(
        readonly reason: 'chain_unread' | 'utxo_cap_unread' | 'provider_refused_unread',
        message: string,
        readonly status: number | null
    ) {
        super(message);
    }
}

/** UTXO reads kept by keptAddressUtxos, by network, endpoints and address. */
const keptUtxos = new Map<string, { until: number; utxos: Promise<EsploraUtxo[]> }>();
const KEPT_UTXOS_MAX = 1000;

/**
 * getAddressUtxos, kept `keepMs` per address when the caller asks for it
 * (`VerifyOptions.utxoKeepMs`), with a read in flight shared. A read that fails
 * is not kept: the next caller reads again.
 */
function keptAddressUtxos(
    address: string,
    network: Network,
    opts: { esploraMainnetBase?: string; esploraSignetBase?: string },
    keepMs: number | undefined
): Promise<EsploraUtxo[]> {
    if (!keepMs || !Number.isFinite(keepMs) || keepMs <= 0) {
        return getAddressUtxos(address, network, opts);
    }
    const key = JSON.stringify([network, opts.esploraMainnetBase, opts.esploraSignetBase, address]);
    const now = Date.now();
    const hit = keptUtxos.get(key);
    if (hit && hit.until > now) return hit.utxos;
    if (keptUtxos.size >= KEPT_UTXOS_MAX) {
        for (const [k, v] of keptUtxos) if (v.until <= now) keptUtxos.delete(k);
        if (keptUtxos.size >= KEPT_UTXOS_MAX) keptUtxos.delete(keptUtxos.keys().next().value!);
    }
    const entry = { until: now + keepMs, utxos: getAddressUtxos(address, network, opts) };
    keptUtxos.set(key, entry);
    entry.utxos.catch(() => {
        if (keptUtxos.get(key) === entry) keptUtxos.delete(key);
    });
    return entry.utxos;
}

/**
 * Enhanced metrics computation per SPEC.md §5.4 and §6.1
 *
 * Supports bond extension with oldest-first greedy UTXO selection
 *
 * @param utxos - Array of UTXOs from Esplora
 * @param bondAmount - Optional bond amount (enables greedy selection)
 * @returns Computed metrics (sats_bonded, days_unspent, confirmed_balance)
 */
function computeMetrics(
    utxos: EsploraUtxo[],
    bondAmount?: number,
    coverSats?: number
): {
    /** Bonded satoshis (confirmed balance or bond amount) */
    sats_bonded: number;
    /** Days since oldest/youngest UTXO */
    days_unspent: number;
    /** Total confirmed balance */
    confirmed_balance: number;
} {
    // Filter out unconfirmed UTXOs
    const confirmedUtxos = utxos.filter((u) => u.status.confirmed);
    if (confirmedUtxos.length === 0) {
        return { sats_bonded: 0, days_unspent: 0, confirmed_balance: 0 };
    }

    // Compute total confirmed balance
    const confirmed_balance = confirmedUtxos.reduce((sum, u) => sum + u.value, 0);

    // If bond extension is present, use oldest-first greedy algorithm
    if (bondAmount !== undefined && bondAmount > 0) {
        // Sort UTXOs by (block_height ASC, txid ASC, vout ASC) - oldest first
        const sorted = [...confirmedUtxos].sort((a, b) => {
            const heightA = a.status.block_height ?? Infinity;
            const heightB = b.status.block_height ?? Infinity;
            if (heightA !== heightB) return heightA - heightB;
            if (a.txid !== b.txid) return a.txid.localeCompare(b.txid);
            return a.vout - b.vout;
        });

        // Greedily select UTXOs until sum >= bond
        let sum = 0;
        let youngestTime = 0;
        for (const utxo of sorted) {
            sum += utxo.value;
            youngestTime = Math.max(youngestTime, utxo.status.block_time || 0);
            if (sum >= bondAmount) break;
        }

        // Age is computed from the youngest UTXO in the bonded set
        const days_unspent = Math.max(
            0,
            Math.floor((Date.now() / 1000 - youngestTime) / (24 * 60 * 60))
        );

        return {
            sats_bonded: bondAmount, // Use exactly bond amount (ignore surplus)
            days_unspent,
            confirmed_balance,
        };
    }

    // Default behavior (no bond extension): sum all confirmed UTXOs
    const sats_bonded = confirmed_balance;

    // A checker asking for an amount gets the age of the coins that make it
    // up, oldest first, not the age of whichever coin is oldest.
    if (coverSats !== undefined && coverSats > 0) {
        const sorted = [...confirmedUtxos].sort(
            (a, b) => (a.status.block_height ?? Infinity) - (b.status.block_height ?? Infinity)
        );
        let sum = 0;
        let youngestTime = 0;
        for (const utxo of sorted) {
            sum += utxo.value;
            youngestTime = Math.max(youngestTime, utxo.status.block_time || Date.now() / 1000);
            if (sum >= coverSats) break;
        }
        const days_unspent = Math.max(
            0,
            Math.floor((Date.now() / 1000 - youngestTime) / (24 * 60 * 60))
        );
        return { sats_bonded, days_unspent, confirmed_balance };
    }

    // Find the oldest confirmed UTXO for days_unspent
    const oldestTime = Math.min(
        ...confirmedUtxos.map((u) => u.status.block_time || Date.now() / 1000)
    );
    const days_unspent = Math.max(0, Math.floor((Date.now() / 1000 - oldestTime) / (24 * 60 * 60)));

    return { sats_bonded, days_unspent, confirmed_balance };
}

/**
 * Verify an OrangeCheck attestation
 *
 * This is the main verification function that:
 * 1. Validates the canonical message format
 * 2. Verifies the Bitcoin signature (BIP-322 or legacy)
 * 3. Fetches and analyzes UTXOs
 * 4. Computes reputation metrics
 *
 * @param input - Verification input (message, address, signature)
 * @param opts - Optional verification options (test mode, audience, esplora bases)
 * @returns Verification outcome with status codes and metrics
 *
 * @example
 * ```typescript
 * const result = await verify({
 *   msg: canonicalMessage,
 *   addr: 'bc1q...',
 *   sig: 'AkcwRAIg...',
 * });
 *
 * if (result.ok) {
 *   console.log('Score:', result.metrics?.score);
 * }
 * ```
 */
export async function verify(input: VerifyInput, opts: VerifyOptions = {}): Promise<VerifyOutcome> {
    checkVerifyOptions(opts);
    const codes: StatusCode[] = [];
    let network: Network = 'mainnet';

    try {
        // Check if we have required fields
        if (!input.msg || !input.addr || !input.sig) {
            codes.push('bad_request');
            return { ok: false, codes, network };
        }

        // Parse canonical message with extensions
        const parsed = parseCanonicalMessage(input.msg);
        network = parsed.network;

        // Compute attestation ID
        const attestation_id = await generateAttestationId(input.msg);

        // One value per key (SPEC §2.2), in an attestation's canonical form (SPEC §7.1 step 1).
        if (parsed.repeated.length > 0 || !isCanonicalAttestation(input.msg)) {
            codes.push('decode_error');
            return { ok: false, codes, network, attestation_id };
        }

        // Validate address consistency
        if (parsed.core.address !== input.addr) {
            codes.push('bad_request');
            return { ok: false, codes, network, attestation_id };
        }

        // The address is on the network the message selects (SPEC §7.1 step 3), before any policy code.
        if (!onNetwork(input.addr, network)) {
            codes.push('bad_request');
            return { ok: false, codes, network, attestation_id };
        }

        // Testnet/Signet policy enforcement
        if ((network === 'testnet' || network === 'signet') && !opts.testMode) {
            codes.push('network_testmode');
            return { ok: false, codes, network, attestation_id };
        }

        // Optional policy checks for extensions.
        // `aud` binds the attestation to an origin. If the caller passed
        // `expectedAud`, the check must be load-bearing — a mismatch is a
        // phishing signal, not an advisory. Fail hard (spec-aligned).
        if (opts.expectedAud) {
            const aud = parsed.extensions['aud'];
            if (!aud || aud !== opts.expectedAud) {
                codes.push('aud_mismatch');
                return { ok: false, codes, network, attestation_id };
            }
        }

        // The signed issue time is an RFC 3339 time (SPEC §7.1.g) and not ahead
        // of this clock by more than the allowed skew.
        const issued = rfc3339Ms(parsed.core.issued_at);
        if (issued === null) {
            codes.push('decode_error');
            return { ok: false, codes, network, attestation_id };
        }
        if (issued > Date.now() + ISSUED_AHEAD_MS) {
            codes.push('not_yet_valid');
            return { ok: false, codes, network, attestation_id };
        }

        // Check message expiration. An expiry that is not an RFC 3339 time is
        // refused as expired: nothing shows it lies ahead.
        if (parsed.expires !== undefined) {
            const exp = rfc3339Ms(parsed.expires);
            if (exp === null || exp < Date.now()) {
                codes.push('expired');
                return { ok: false, codes, network, attestation_id };
            }
        }

        // Enhanced signature verification
        let sigCode = await verifySignature({
            addr: input.addr,
            msg: input.msg,
            sig: input.sig,
            ...(input.scheme && { scheme: input.scheme }),
        });
        // SPEC §7.1 step 4: a signature that verifies is judged with no evidence, since issued_at is the signer's claim.
        if (opts.keyHolder && (sigCode === 'sig_ok_bip322' || sigCode === 'sig_ok_legacy')) {
            const k = await judgeKeyHolder(opts.keyHolder, input.addr, {});
            if (k === 'refused') sigCode = 'sig_key_held';
            else if (k === 'unread') sigCode = 'sig_key_unread';
        }
        codes.push(sigCode);

        const sigOk = sigCode === 'sig_ok_bip322' || sigCode === 'sig_ok_legacy';
        if (!sigOk) {
            return {
                ok: false,
                codes,
                network,
                attestation_id,
                identities: parsed.core.identities,
            };
        }

        // A bond: value SPEC §2.2 does not allow is a failed attestation, never "no bond".
        if (parsed.bondMalformed) {
            codes.push('bond_malformed');
            return {
                ok: false,
                codes,
                network,
                attestation_id,
                identities: parsed.core.identities,
            };
        }

        // Enhanced UTXO analysis and metrics computation
        try {
            const utxos = await keptAddressUtxos(
                input.addr,
                network,
                {
                    esploraMainnetBase: opts.esploraMainnetBase,
                    esploraSignetBase: opts.esploraSignetBase,
                },
                opts.utxoKeepMs
            );

            // Compute metrics with bond extension support (SPEC.md §5.4)
            const { sats_bonded, days_unspent, confirmed_balance } = computeMetrics(
                utxos,
                parsed.bond,
                opts.coverSats
            );

            // If bond extension is present, enforce minimum balance (SPEC.md §5.4.c)
            if (parsed.bond !== undefined && parsed.bond > 0) {
                if (confirmed_balance < parsed.bond) {
                    codes.push('bond_insufficient');
                    log.warn(
                        {
                            bond: parsed.bond,
                            confirmed_balance,
                            address: input.addr,
                        },
                        'Bond extension: insufficient balance'
                    );
                    return {
                        ok: false,
                        codes,
                        network,
                        attestation_id,
                        identities: parsed.core.identities,
                    };
                }
            }

            // Analyze bond status
            if (sats_bonded <= 0) {
                codes.push('bond_zero');
                // Check for pending UTXOs
                if (utxos.some((u) => !u.status.confirmed)) {
                    codes.push('bond_pending');
                }
                return {
                    ok: false,
                    codes,
                    network,
                    attestation_id,
                    identities: parsed.core.identities,
                };
            } else {
                codes.push('bond_confirmed');
            }

            // Compute final metrics with enhanced scoring
            const metrics: Metrics = {
                sats_bonded,
                days_unspent,
                score: (computeScore(sats_bonded, days_unspent, { algorithm: 'v0' }) as number),
            };

            return {
                ok: true,
                codes,
                network,
                attestation_id,
                identities: parsed.core.identities,
                metrics,
            };
        } catch (utxoError) {
            log.error({ err: utxoError }, 'UTXO fetch failed');
            if (!(utxoError instanceof UtxoReadError)) {
                codes.push('bad_request');
                return { ok: false, codes, network, attestation_id };
            }
            // Unread, not a verdict. An outage keeps bad_request beside chain_unread,
            // as every decoder before 1.21.0 reads an outage by sig_ok_* + bad_request;
            // the cap and a refusal never carry it, so none of them can fail those open.
            if (utxoError.reason === 'chain_unread') codes.push('bad_request');
            codes.push(utxoError.reason);
            return {
                ok: false,
                codes,
                network,
                attestation_id,
                ...(utxoError.status !== null && utxoError.reason === 'provider_refused_unread'
                    ? { chain_status: utxoError.status }
                    : {}),
            };
        }
    } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e ?? 'decode_error');
        if (msg === 'decode_error') {
            codes.push('decode_error');
        } else {
            codes.push('bad_request');
        }
        return { ok: false, codes, network };
    }
}
