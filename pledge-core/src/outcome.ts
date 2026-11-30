// createOutcome() + verifyOutcome() — SPEC §4.

import { sha256 } from '@noble/hashes/sha256';

import {
    canonicalOutcomeMessage,
    canonicalOutcomeMessageBytes,
    canonicalPledgeMessageBytes,
    computeOutcomeId,
    hexEncode,
    readOutcomeInput,
    validateOutcomeInput,
} from './canonical.js';
import { judgeKeyHolder, type KeyHolderCheck } from './key-holder.js';
import {
    ENVELOPE_VERSION,
    type CreateOutcomeInput,
    type OutcomeCanonicalInput,
    type OutcomeEnvelope,
    type PledgeCanonicalInput,
    type PledgeErrorCode,
    type VerifyErr,
    type VerifyOutcomeInput,
    type VerifyOutcomeOk,
    type VerifyOutcomeResult,
} from './types.js';
import { PledgeError } from './pledge.js';

/**
 * SPEC §4.3 — does this outcome envelope require a BIP-322 signature?
 *
 * Discriminator is `resolved_by`, not `mechanism`. The five deterministic
 * mechanisms always have resolved_by="deterministic" and sig=null.
 * counterparty_signs normally has resolved_by=<counterparty.address> and a
 * signature — UNLESS the outcome is `expired_unresolved`, in which case the
 * verifier deterministically classifies the deadline passing without a
 * counterparty signature, so resolved_by="deterministic" and sig=null
 * (test vector v16 pins this nuance).
 */
export function outcomeRequiresSignature(input: { resolved_by: string }): boolean {
    return input.resolved_by !== 'deterministic';
}

/**
 * Build, validate, and (when required) sign an outcome envelope.
 *
 * For deterministic mechanisms (chain_state, nostr_event_exists,
 * http_get_hash, dns_record, vote_resolves), pass no signer — the SDK leaves
 * sig === null per §4.3. Evidence naming stamp_published is refused (§3.4.4).
 *
 * For counterparty_signs, pass the counterparty's signer (whose `address`
 * equals input.resolved_by). The signature commits to the lowercase hex of
 * the outcome id.
 */
export async function createOutcome(input: CreateOutcomeInput): Promise<OutcomeEnvelope> {
    const v = validateOutcomeInput(input);
    if (!v.ok) throw new PledgeError('E_OUTCOME_MALFORMED', v.reason);

    const requiresSig = outcomeRequiresSignature(input);

    if (requiresSig) {
        if (!input.signer) {
            throw new PledgeError(
                'E_OUTCOME_BAD_SIG',
                `resolved_by="${input.resolved_by}" requires a signer (only resolved_by="deterministic" outcomes leave sig=null)`,
            );
        }
        if (input.signer.address !== input.resolved_by) {
            throw new PledgeError(
                'E_OUTCOME_RESOLVER_UNAUTHORIZED',
                `signer.address (${input.signer.address}) must equal resolved_by (${input.resolved_by})`,
            );
        }
    }
    // Inverse case (resolved_by="deterministic", sig=null) is the default —
    // any of the five deterministic mechanisms or a counterparty_signs
    // expired_unresolved fall here. No additional gate needed; the SDK simply
    // emits sig=null below.

    const canon: OutcomeCanonicalInput = {
        pledge_id: input.pledge_id,
        outcome: input.outcome,
        resolved_at: input.resolved_at,
        resolved_by: input.resolved_by,
        evidence: input.evidence,
        dispute_window_ends_at: input.dispute_window_ends_at,
    };

    const id = computeOutcomeId(canon);

    const envelope: OutcomeEnvelope = {
        v: ENVELOPE_VERSION,
        kind: 'pledge-outcome',
        id,
        pledge_id: input.pledge_id,
        outcome: input.outcome,
        resolved_at: input.resolved_at,
        resolved_by: input.resolved_by,
        evidence: input.evidence,
        dispute_window_ends_at: input.dispute_window_ends_at,
        sig: null,
    };

    if (requiresSig) {
        const sigValue = await input.signer!.signMessage(id);
        envelope.sig = {
            alg: 'bip322',
            pubkey: input.signer!.address,
            value: sigValue,
        };
    }

    return envelope;
}

/**
 * Build an outcome envelope from a canonical input + an optional externally-
 * obtained BIP-322 signature. Companion to ``createOutcome`` for external-sig
 * flows.
 *
 * Discriminator (SPEC §4.3):
 *   - resolved_by === "deterministic": pass ``sigValue=undefined``.
 *     Envelope.sig will be null.
 *   - resolved_by === <address>: pass ``sigValue`` (the BIP-322 over the
 *     lowercase-hex outcome id). Envelope.sig.pubkey defaults to
 *     ``resolved_by``.
 *
 * Throws PledgeError on invalid input or sig/no-sig mismatch with the
 * deterministic discriminator.
 */
export function wrapOutcomeEnvelope(
    input: OutcomeCanonicalInput,
    sigValue?: string,
): OutcomeEnvelope {
    const v = validateOutcomeInput(input);
    if (!v.ok) throw new PledgeError('E_OUTCOME_MALFORMED', v.reason);

    const requiresSig = input.resolved_by !== 'deterministic';
    if (requiresSig && sigValue === undefined) {
        throw new PledgeError(
            'E_OUTCOME_BAD_SIG',
            `resolved_by="${input.resolved_by}" requires a signature; pass sigValue or use createOutcome with a signer`,
        );
    }
    if (!requiresSig && sigValue !== undefined) {
        throw new PledgeError(
            'E_OUTCOME_MALFORMED',
            'resolved_by="deterministic" outcomes MUST have envelope.sig = null; do not pass sigValue',
        );
    }

    const id = computeOutcomeId(input);

    return {
        v: ENVELOPE_VERSION,
        kind: 'pledge-outcome',
        id,
        pledge_id: input.pledge_id,
        outcome: input.outcome,
        resolved_at: input.resolved_at,
        resolved_by: input.resolved_by,
        evidence: input.evidence,
        dispute_window_ends_at: input.dispute_window_ends_at,
        sig: requiresSig
            ? { alg: 'bip322', pubkey: input.resolved_by, value: sigValue! }
            : null,
    };
}

export async function verifyOutcome(input: VerifyOutcomeInput): Promise<VerifyOutcomeResult> {
    const env = input.envelope;
    if (input.keyHolder !== undefined && typeof input.keyHolder !== 'function') {
        throw new TypeError('verifyOutcome: keyHolder must be a function');
    }

    if (env.v !== ENVELOPE_VERSION) {
        return err('E_UNSUPPORTED_VERSION', `outcome envelope v=${env.v} not supported`);
    }

    const shape = checkOutcomeShape(env);
    if (shape) return shape;

    // Fail CLOSED on a missing pledge. Skipping authorization has to be a
    // decision the caller states, the same way vote-core's tally refuses to run
    // without either a signature verifier or an explicit skip.
    if (!input.pledge && !input.skipResolverAuthorization) {
        return err(
            'E_OUTCOME_RESOLVER_UNAUTHORIZED',
            'verifyOutcome requires the pledge this outcome resolves, or an explicit ' +
                'skipResolverAuthorization:true to state that authority is not being checked',
        );
    }
    if (input.pledge) {
        const authz = checkResolverAuthorized(env, input.pledge);
        if (authz) return authz;
    }

    const canon: OutcomeCanonicalInput = {
        pledge_id: env.pledge_id,
        outcome: env.outcome,
        resolved_at: env.resolved_at,
        resolved_by: env.resolved_by,
        evidence: env.evidence,
        dispute_window_ends_at: env.dispute_window_ends_at,
    };
    const fieldCheck = readOutcomeInput(canon);
    if (!fieldCheck.ok) return err('E_OUTCOME_MALFORMED', fieldCheck.reason);

    const reconstructed = canonicalOutcomeMessage(canon);
    const reconstructedId = hexEncode(sha256(canonicalOutcomeMessageBytes(canon)));
    if (reconstructedId !== env.id) {
        return err(
            'E_OUTCOME_BAD_ID',
            `reconstructed id ${reconstructedId} != envelope.id ${env.id}`,
        );
    }

    // Signature requirement keys off resolved_by per SPEC §4.3 (see
    // outcomeRequiresSignature() for the nuance around expired_unresolved).
    const requiresSig = outcomeRequiresSignature(env);

    if (requiresSig) {
        if (!env.sig) {
            return err(
                'E_OUTCOME_BAD_SIG',
                `resolved_by="${env.resolved_by}" requires a signature but envelope.sig is null`,
            );
        }
        if (env.sig.pubkey !== env.resolved_by) {
            return err(
                'E_OUTCOME_RESOLVER_UNAUTHORIZED',
                `sig.pubkey (${env.sig.pubkey}) must equal resolved_by (${env.resolved_by})`,
            );
        }
        if (!input.skipSignatureVerification) {
            if (!input.verifyBip322) {
                return err('E_OUTCOME_BAD_SIG', 'no BIP-322 verifier supplied');
            }
            const ok = await input.verifyBip322(env.id, env.sig.value, env.sig.pubkey);
            if (!ok) return err('E_OUTCOME_BAD_SIG', 'BIP-322 signature did not verify');
        }
    } else {
        if (env.sig !== null) {
            return err(
                'E_OUTCOME_MALFORMED',
                'resolved_by="deterministic" outcomes MUST have envelope.sig = null',
            );
        }
    }

    // SPEC §9.1 step 6: a signed outcome's key holder, for resolved_by, with no evidence.
    let keyHolder: KeyHolderCheck = { status: 'unchecked' };
    if (requiresSig && input.keyHolder) {
        const k = await judgeKeyHolder(input.keyHolder, env.resolved_by, {});
        if (k.status === 'refused') {
            return err('E_OUTCOME_KEY_HOLDER_REFUSED', `the key holder of ${env.resolved_by} refuses the outcome (${k.reason})`);
        }
        keyHolder = k;
    }

    const result: VerifyOutcomeOk = {
        ok: true,
        envelope: env,
        canonicalMessage: reconstructed,
        id: env.id,
        recomputeRequired: !requiresSig,
        counterClaim: input.pledge ? isCounterClaim(env, input.pledge) : false,
        keyHolder,
    };
    return result;
}

/**
 * SPEC §1 (Resolver) and SECURITY §6: is this envelope's resolver actually
 * entitled to resolve THIS pledge?
 *
 * Before this existed, `verifyOutcome` checked only that `sig.pubkey` equalled
 * `resolved_by` — which a forger satisfies trivially by naming their own
 * address and signing with their own key. Proven end to end against the
 * published core: an outcome from an unrelated address, and an unsigned one
 * with `resolved_by: "deterministic"`, both verified clean and classified a
 * stranger's pledge as `broken`. Public exposure is the whole enforcement
 * mechanism of this protocol, so a forged `broken` is the attack.
 *
 * Two bindings, both required:
 *   1. the outcome names THIS pledge (`pledge_id` recomputed, not trusted), and
 *   2. the resolver is the one §1 names for that pledge's mechanism —
 *      the counterparty for `counterparty_signs`, the literal "deterministic"
 *      for the five deterministic mechanisms and `vote_resolves`.
 */
/** A swearer's counter-claim under counterparty_signs: it contradicts, never settles (§4.5). */
function isCounterClaim(env: OutcomeEnvelope, pledge: PledgeCanonicalInput): boolean {
    return (
        pledge.resolution.mechanism === 'counterparty_signs' &&
        env.resolved_by === pledge.swearer &&
        env.resolved_by !== pledge.counterparty
    );
}

function checkResolverAuthorized(
    env: OutcomeEnvelope,
    pledge: PledgeCanonicalInput,
): VerifyErr | null {
    const expectedPledgeId = hexEncode(sha256(canonicalPledgeMessageBytes(pledge)));
    if (env.pledge_id !== expectedPledgeId) {
        return err(
            'E_OUTCOME_RESOLVER_UNAUTHORIZED',
            `outcome.pledge_id ${env.pledge_id} does not match the supplied pledge (${expectedPledgeId})`,
        );
    }

    const mechanism = pledge.resolution.mechanism;
    if (env.evidence.mechanism !== mechanism) {
        return err(
            'E_OUTCOME_EVIDENCE_MISMATCH',
            `evidence.mechanism (${env.evidence.mechanism}) is not the pledge's mechanism (${mechanism})`,
        );
    }
    if (mechanism === 'counterparty_signs') {
        if (pledge.counterparty === null) {
            return err(
                'E_OUTCOME_RESOLVER_UNAUTHORIZED',
                'counterparty_signs pledge names no counterparty, so no resolver is authorized',
            );
        }
        // The counterparty settles; the swearer may only counter-claim (§4.5).
        if (env.resolved_by !== pledge.counterparty && env.resolved_by !== pledge.swearer) {
            return err(
                'E_OUTCOME_RESOLVER_UNAUTHORIZED',
                `resolved_by (${env.resolved_by}) is neither the pledge's counterparty (${pledge.counterparty}) nor its swearer`,
            );
        }
        // A signed outcome comes within the pledge's window (§3.4.2, §11.10).
        // resolved_at is its signer's own claim, so this catches only an
        // honestly dated late one.
        if (!(Date.parse(env.resolved_at) < Date.parse(pledge.expires_at))) {
            return err(
                'E_OUTCOME_MALFORMED',
                `resolved_at (${env.resolved_at}) is not before the pledge's expires_at (${pledge.expires_at})`,
            );
        }
        return null;
    }

    // Every other mechanism resolves as a pure function of public state, so the
    // only legitimate resolver is the literal string. An address here means
    // someone is asserting an outcome they are not entitled to assert.
    if (env.resolved_by !== 'deterministic') {
        return err(
            'E_OUTCOME_RESOLVER_UNAUTHORIZED',
            `mechanism "${mechanism}" resolves deterministically, so resolved_by must be "deterministic", not ${env.resolved_by}`,
        );
    }
    // A deterministic outcome evaluates public state AT resolution, so it cannot
    // be dated before the pledge resolves (or, for expired_unresolved, expires).
    // Block-typed resolves_at has no wall clock to compare here; the caller's
    // recomputation (recomputeRequired) covers it.
    const resolvedMs = Date.parse(env.resolved_at);
    if ('time' in pledge.resolves_at && !(resolvedMs >= Date.parse(pledge.resolves_at.time))) {
        return err(
            'E_OUTCOME_MALFORMED',
            `resolved_at (${env.resolved_at}) precedes the pledge's resolves_at (${pledge.resolves_at.time})`,
        );
    }
    if (env.outcome === 'expired_unresolved' && !(resolvedMs >= Date.parse(pledge.expires_at))) {
        return err(
            'E_OUTCOME_MALFORMED',
            `expired_unresolved resolved_at (${env.resolved_at}) precedes the pledge's expires_at (${pledge.expires_at})`,
        );
    }
    return null;
}

function checkOutcomeShape(env: OutcomeEnvelope): VerifyErr | null {
    if (env.kind !== 'pledge-outcome') {
        return err('E_OUTCOME_MALFORMED', 'envelope.kind must be "pledge-outcome"');
    }
    if (typeof env.id !== 'string' || !/^[0-9a-f]{64}$/.test(env.id)) {
        return err('E_OUTCOME_MALFORMED', 'envelope.id must be 64 lowercase hex chars');
    }
    if (typeof env.pledge_id !== 'string' || !/^[0-9a-f]{64}$/.test(env.pledge_id)) {
        return err('E_OUTCOME_MALFORMED', 'envelope.pledge_id must be 64 lowercase hex chars');
    }
    if (!env.evidence || typeof env.evidence.mechanism !== 'string') {
        return err('E_OUTCOME_MALFORMED', 'envelope.evidence invalid');
    }
    return null;
}

function err(code: PledgeErrorCode, message: string): VerifyErr {
    return { ok: false, code, message };
}
