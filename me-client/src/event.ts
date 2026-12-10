/**
 * `oc.event.fire` — escape hatch for firing a billable envelope under
 * any subtype that isn't already covered by `oc.session.create` or
 * `oc.payment.authorize`. Useful for `stamp_signing`,
 * `attest_verification_at_gate`, `scoped_action_authorization`,
 * `kyc_tier_upgrade`, etc.
 *
 *   import { oc } from '@orangecheck/me-client';
 *
 *   const res = await oc.event.fire({
 *     project_key: 'pk_live_yourcompany',
 *     subtype: 'stamp_signing',
 *     action_label: 'review · march invoice',
 *   });
 *   if (res.earned) {
 *     // res.event.id, res.event.gross_fee_sats, res.event.user_earned_sats
 *   } else if (res.reason === 'not_billed') {
 *     // Recorded, and it paid nobody (a test project's, or charged nothing):
 *     // res.event is the record, res.detail says why.
 *   } else {
 *     // Not paying now (res.reason === 'not_paying'): no event recorded or
 *     // charged. res.next_pay_period says when paying starts, if scheduled.
 *   }
 *
 * Paying users is optional: a project pays only inside its pay periods
 * (always, in promos, or never), so firing from code that runs all the time
 * is safe; outside them every call returns `earned: false, reason: 'not_paying'`.
 *
 *   // For percent_of_amount-priced subtypes, include the underlying amount:
 *   const verify = await oc.event.fire({
 *     project_key: 'pk_live_yourcompany',
 *     subtype: 'attest_verification_at_gate',
 *     payment_amount_sats: 50_000,
 *   });
 *
 * The class is determined by SUBTYPE_CLASS server-side; what the user
 * earns is computed via computeFees(); the receipt is recorded under the
 * project_key and shows on the project's Receipts tab at ochk.app.
 */

import {
    computeFees,
    sitePaysFor,
    type BillableEvent,
    type DropResponseBlock,
    type EventKey,
    type IntegratorEventConfig,
    type IntegratorPriceConfig,
} from './types';
import type { PayPeriod } from './pay-periods';
import { payingAt } from './pay-periods';
import { api } from './transport';

export interface FireEventOptions {
    /** Your project_key (e.g. `pk_live_yourcompany`). Required. */
    project_key: string;
    /** Billable event key · a built-in subtype OR a custom key defined on your
     *  project catalog. Class + label are resolved server-side from the catalog. */
    subtype: EventKey;
    /** What happened, in your words ("Connected Claude to their Studio"):
     *  up to 280 characters of plain text, signed into the receipt. The
     *  person sees it on their activity and on the receipt's page; without
     *  one they see orangecheck's name for a built-in, or your own event's
     *  key. Kept for a class B event and for your own events; a class A or
     *  C built-in drops it. One that is not a string, is over 280
     *  characters or has a character that hides or reorders text is 422
     *  `invalid_action_label`. */
    action_label?: string;
    /** A note shown to the person the event names: up to 280 characters of
     *  plain text. Public: it is in the event's receipt, which anyone with its
     *  link can read. Kept for a class A event and for your own events; a
     *  class B or C built-in drops it. A note that is not a string, is over
     *  280 characters or has a character that hides or reorders text is 422
     *  `invalid_note`. */
    note?: string;
    /** The payment the event is about, in whole sats above 0. Required when
     *  the event is priced as a percent of it (an agent's event by the agent
     *  price, when one is set), else 400 `payment_amount_sats_required`;
     *  ignored otherwise. */
    payment_amount_sats?: number;
    /** @deprecated Ignored. me.ochk.io does not read it, so it is never
     *  stored or published, and `fire` no longer sends it. Kept so existing
     *  callers still compile. */
    metadata?: Record<string, unknown>;
    /** Per OCHK-V3-PLAN §7 phase-1 · when true, the event was fired
     *  by an oc-agent delegation rather than a human acting under their
     *  own session. The integrator's IntegratorEventConfig.agent block
     *  applies the override (or refuses · 422 agent_refused).
     *
     *  Set this when an autonomous agent (oc-agent kind 30084 action
     *  envelope) is the source of the event. Don't set it for events
     *  the human user clicked themselves. */
    is_agent?: boolean;
    /** The project's HMAC signing secret. When provided, the SDK signs the
     *  request with X-OC-Signature, authenticating the call as the INTEGRATOR.
     *  REQUIRED in test mode as well as live — without it the server 401s,
     *  because a user session alone proves a user, never the paying project.
     *  The one exception is a session that owns the project (the CLI
     *  test-fire path), which is not a shape a backend should rely on.
     *  SERVER-SIDE
     *  ONLY: never ship this secret to a browser. Find/rotate it on the project
     *  Keys tab (/me/projects/<id>/keys). */
    signingSecret?: string;
    /** Who earns: their account id, the `did:oc` that `/api/auth/me` returns
     *  as `did_oc`.
     *
     *  This is the BACKEND path, and it is the one to prefer. Your server
     *  signs the request with `signingSecret`, the signature covers these
     *  bytes, and the earner rides inside them — so the signature is your
     *  project asserting "this identity did this on my site". No browser, no
     *  user cookie, and no reason for your backend to be holding your users'
     *  session tokens at all.
     *
     *  REQUIRES `signingSecret`. A session alone may never name an earner: it
     *  proves a user, not a project, and that would let any signed-in caller
     *  credit anybody. */
    accountId?: string;
    /** @deprecated Use `accountId`. Same value: it was always an account id,
     *  never a Bitcoin address. */
    userAddress?: string;
    /** The forwarded user oc_session JWT (the `token` from the sign-in popup
     *  result). Identifies which user earns when `accountId` is
     *  not given. Pass it per-call for stateless, concurrency-safe server-side
     *  firing — preferred over the process-global setBearerToken when your
     *  backend serves many users. A same-origin family integrator (*.ochk.io)
     *  can omit it; the oc_session cookie rides automatically. */
    bearerToken?: string;
    /** Idempotency key (e.g. a UUID v7 per logical event). A retry with the
     *  same key returns the prior event rather than double-billing. A signed
     *  request is also processed once by its signature: the same signed bytes
     *  sent again return the first event, whatever key they carry. */
    idempotencyKey?: string;
}

/** What `oc.event.fire` answers. */
export type FireEventResult =
    | {
          ok: true;
          /** The event pays the person: the project paid its fee and the
           *  person earned their share. In preview (`escrow_mode: 'simulation'`)
           *  both are a preview, answered as the live event would be, and no
           *  sats moved. A test project's event never earns. */
          earned: true;
          event: BillableEvent;
          /** Subscribed webhooks queued to be sent after the answer, 0 on a replay. */
          webhooks_queued: number;
          /** @deprecated The same count as `webhooks_queued`: queued, not delivered. */
          webhooks_fired: number;
          /** The mode the event was recorded in. Absent on a replay. */
          escrow_mode?: 'simulation' | 'live';
          /** The drop window the person's share vests in, when a drop schedule covers the subtype. */
          drop?: DropResponseBlock;
          /** Set when the same Idempotency-Key, or the same signed bytes, already
           *  landed: `event` is the prior one, and nothing was recorded again. */
          idempotent_replay?: boolean;
          /** Only in preview: that no sats moved. */
          simulation_mode_note?: string;
      }
    | {
          ok: true;
          /** The event was recorded and paid nobody: a test project's event,
           *  however it was billed, or one in preview from a project with no
           *  preview credit yet. */
          earned: false;
          reason: 'not_billed';
          /** `reason` in words. */
          detail: string;
          event: BillableEvent;
          /** Subscribed webhooks queued to be sent after the answer, 0 on a replay. */
          webhooks_queued: number;
          /** @deprecated The same count as `webhooks_queued`: queued, not delivered. */
          webhooks_fired: number;
          /** The mode the event was recorded in. Absent on a replay. */
          escrow_mode?: 'simulation' | 'live';
          /** The drop window the person's share vests in, when a drop schedule covers the subtype. */
          drop?: DropResponseBlock;
          /** Set when the same Idempotency-Key, or the same signed bytes, already
           *  landed: `event` is the prior one, and nothing was recorded again. */
          idempotent_replay?: boolean;
          /** Only in preview: that no sats moved. */
          simulation_mode_note?: string;
      }
    | {
          ok: true;
          /** The project isn't paying its users now. No event recorded or charged. */
          earned: false;
          reason: 'not_paying';
          detail: string;
          /** The next pay period, or null when none is scheduled. */
          next_pay_period: PayPeriod | null;
      };

/** HMAC-SHA256 hex via Web Crypto — works in Node 20+ and the browser with no
 *  node:crypto import (keeps this package isomorphic). Signing only ever runs
 *  server-side because it needs the project secret. */
async function hmacSha256Hex(secret: string, message: string): Promise<string> {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
        'raw',
        enc.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    );
    const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
    return Array.from(new Uint8Array(sig))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
}

/** Build the X-OC-Signature header for a request body, byte-matching the
 *  server's event-signature.ts contract: `t=<unix>,v1=hmac_sha256(secret,
 *  `${t}.${body}`)`. The `body` MUST be the exact JSON string the transport
 *  transmits: the server verifies the raw bytes it received. `t` must be
 *  within the last 300 seconds and at most 60 ahead of the server's clock. */
export async function signBody(secret: string, serializedBody: string): Promise<string> {
    const t = Math.floor(Date.now() / 1000);
    const mac = await hmacSha256Hex(secret, `${t}.${serializedBody}`);
    return `t=${t},v1=${mac}`;
}

async function fire(options: FireEventOptions): Promise<FireEventResult> {
    if (!options.project_key) {
        throw new Error('event.fire requires project_key');
    }
    if (!options.subtype) {
        throw new Error('event.fire requires subtype');
    }
    // Fail here rather than letting the server 401 — the mistake is always the
    // same one (naming an earner from a browser or an unsigned backend call),
    // and the round-trip tells you less than this sentence does.
    if (
        options.accountId !== undefined &&
        options.userAddress !== undefined &&
        options.accountId !== options.userAddress
    ) {
        throw new Error('event.fire: accountId and userAddress name different earners');
    }
    const earner = options.accountId ?? options.userAddress;
    if (earner && !options.signingSecret) {
        throw new Error(
            'event.fire: accountId names who earns, so it requires signingSecret — ' +
                'the signature over the request body is what authorises that earner. ' +
                'Without the secret, pass bearerToken (or rely on the oc_session cookie) ' +
                'and the caller earns instead.'
        );
    }

    // Build the request body from server-recognized fields ONLY — never let the
    // signing secret or bearer token leak into the transmitted payload.
    const requestBody: Record<string, unknown> = {
        project_key: options.project_key,
        subtype: options.subtype,
    };
    if (options.payment_amount_sats !== undefined)
        requestBody.payment_amount_sats = options.payment_amount_sats;
    if (options.action_label !== undefined) requestBody.action_label = options.action_label;
    if (options.note !== undefined) requestBody.note = options.note;
    if (options.is_agent !== undefined) requestBody.is_agent = options.is_agent;
    // Inside the signed bytes on purpose — see `accountId` above.
    if (earner !== undefined) requestBody.user_address = earner;

    const headers: Record<string, string> = {};
    if (options.idempotencyKey) headers['idempotency-key'] = options.idempotencyKey;
    if (options.signingSecret) {
        // Sign the exact bytes the transport sends: it JSON.stringify's the same
        // object reference, so this string is byte-identical to what lands.
        headers['x-oc-signature'] = await signBody(
            options.signingSecret,
            JSON.stringify(requestBody)
        );
    }

    return api<FireEventResult>('/api/integrator/event', {
        method: 'POST',
        body: requestBody,
        headers,
        bearerToken: options.bearerToken,
    });
}

/** One event in a batch · same shape as the per-event request minus
 *  project_key (which is hoisted to the batch level). */
export interface BatchEventInput {
    /** Billable event key · built-in subtype or a custom project key. */
    subtype: EventKey;
    /** As on `fire`: whole sats above 0, required when the event is priced
     *  as a percent of it, else the entry is rejected
     *  `payment_amount_sats_required`. */
    payment_amount_sats?: number;
    /** Human-readable label that appears in /me/earn. */
    action_label?: string;
    /** A note shown to the person the event names: up to 280 characters of
     *  plain text. Public: it is in the event's receipt, which anyone with its
     *  link can read. Kept for a class A event and for your own events; a
     *  class B or C built-in drops it. A note that is not a string, is over
     *  280 characters or has a character that hides or reorders text
     *  rejects the entry with code `invalid_note`. */
    note?: string;
    /** Per-event idempotency key. Distinct from the batch-level retry —
     *  if the SDK retries the same batch, events that already landed
     *  collapse to a `duplicate` status with the prior payload. */
    idempotency_key?: string;
    /** Per OCHK-V3-PLAN §7 phase-1 · per-event agent flag. A single
     *  batch can mix agent + human events when a backend interleaves
     *  them. The integrator's per-subtype agent override applies per
     *  event independently. */
    is_agent?: boolean;
}

/** Per-event result inside the batch response. Status codes:
 *  - `recorded` · the event landed; `event` is the canonical billable
 *    payload exactly as a per-event POST would return.
 *  - `duplicate` · idempotency-key matched a prior event; `event` is
 *    the prior payload.
 *  - `rejected` · validation or site-cap failure; `code` names it, to
 *    switch on, and `reason` says it in words. A server older than the
 *    codes sends `reason` alone. The other events in the batch are
 *    unaffected.
 *  - `not_paying` · the project isn't paying its users now; no event was
 *    recorded or charged. */
/** Why me.ochk.io rejected one event in a batch: a rejected entry's `code`. */
export type BatchRejectCode =
    | 'subtype_required'
    | 'invalid_note'
    | 'invalid_action_label'
    | 'event_not_enabled'
    | 'event_class_invalid'
    | 'payment_amount_sats_required'
    | 'agent_refused'
    | 'earning_below_one_sat'
    | 'site_cap_exceeded'
    | 'idempotency_key_too_long'
    | 'duplicate_idempotency_key'
    | 'idempotency_key_in_flight'
    | 'identity_cap_reached'
    | 'escrow_depleted'
    | 'write_failed'
    | 'outcome_unknown';

export type BatchEventResult =
    | {
          index: number;
          status: 'recorded';
          event: BillableEvent;
          /** The drop window the person's share vests in, when a drop schedule covers the subtype. */
          drop?: DropResponseBlock;
      }
    | {
          index: number;
          status: 'duplicate';
          event: BillableEvent;
      }
    | {
          index: number;
          status: 'rejected';
          /** Absent from a server older than the codes. */
          code?: BatchRejectCode;
          reason: string;
      }
    | {
          index: number;
          status: 'not_paying';
      };

export interface FireBatchOptions {
    /** Your project_key. Required. All events in the batch bill against
     *  this project_key + the authenticated session. */
    project_key: string;
    /** 1 to 100 events. Larger batches must be split client-side. */
    events: BatchEventInput[];
    /** The project's HMAC signing secret · REQUIRED in live mode (same
     *  contract as event.fire). Server-side only. */
    signingSecret?: string;
    /** The forwarded user oc_session JWT · pass per-call for stateless
     *  server-side firing (see FireEventOptions.bearerToken). */
    bearerToken?: string;
}

export interface FireBatchResponse {
    ok: boolean;
    results: BatchEventResult[];
    /** Present when the project isn't paying now: the next period, or null. */
    next_pay_period?: PayPeriod | null;
    escrow_mode: 'simulation' | 'live';
    simulation_mode_note?: string;
}

/**
 * `oc.event.fireBatch` — bulk-ingest up to 100 billable envelopes
 * under one project_key in a single HTTP round-trip.
 *
 * Wins amortize across the batch: one auth roundtrip, one project
 * lookup, one scope-grants resolve, parallel KV writes via Promise.all.
 * For a 50-event batch the server-side processing time drops from
 * ~3-4.5 seconds (50 sequential per-event POSTs) to ~100-200ms.
 *
 *   import { oc } from '@orangecheck/me-client';
 *
 *   const res = await oc.event.fireBatch({
 *     project_key: 'pk_live_yourcompany',
 *     events: [
 *       { subtype: 'session_creation' },
 *       { subtype: 'page_view', action_label: 'home' },
 *       { subtype: 'page_view', action_label: 'pricing' },
 *     ],
 *   });
 *   for (const r of res.results) {
 *     if (r.status === 'recorded') console.log('+', r.event.id, r.event.gross_fee_sats);
 *     else if (r.status === 'duplicate') console.log('~ idempotent replay', r.event.id);
 *     else if (r.status === 'not_paying') console.log('- not paying users now');
 *     else console.log('!', r.reason);
 *   }
 *
 * Failure modes:
 *   - 400 if events.length === 0 or > 100, or events[].subtype missing
 *   - 403 if the project is frozen or the domain is unverified
 *   - 429 if the project's rate limit (1000 events/sec sustained) is
 *     exceeded; Retry-After header indicates backoff.
 *
 * Per OCHK-V3-PLAN §12.2.
 */
async function fireBatch(options: FireBatchOptions): Promise<FireBatchResponse> {
    if (!options.project_key) {
        throw new Error('event.fireBatch requires project_key');
    }
    if (!Array.isArray(options.events) || options.events.length === 0) {
        throw new Error('event.fireBatch requires at least one event');
    }
    if (options.events.length > 100) {
        throw new Error(
            `event.fireBatch · max 100 events per call (got ${options.events.length}). Split client-side.`
        );
    }

    // Body excludes the secret/token — only project_key + events go on the wire.
    const requestBody = { project_key: options.project_key, events: options.events };
    const headers: Record<string, string> = {};
    if (options.signingSecret) {
        headers['x-oc-signature'] = await signBody(
            options.signingSecret,
            JSON.stringify(requestBody)
        );
    }

    return api<FireBatchResponse>('/api/integrator/event/batch', {
        method: 'POST',
        body: requestBody,
        headers,
        bearerToken: options.bearerToken,
    });
}

/** Result of replay-verifying a billable envelope against the
 *  integrator's price config. Every field returned tells the caller
 *  WHY a divergence happened — they can render it directly. */
export interface VerifyEventResult {
    /** True iff every expected fee equals the recorded fee. */
    ok: boolean;
    /** Issues found during verification, with field-level granularity
     *  so callers can highlight exactly which line is off. */
    issues: Array<{
        field:
            | 'gross_fee_sats'
            | 'platform_fee_sats'
            | 'user_earned_sats'
            | 'site_rebate_sats'
            | 'subtype_disabled'
            | 'subtype_unconfigured'
            | 'percent_amount_missing'
            | 'agent_refused'
            | 'outside_pay_period';
        expected: number | null;
        actual: number | null;
        message: string;
    }>;
    /** What computeFees() returned for the envelope's subtype + amount,
     *  given the integrator's current price config. Useful for the
     *  /audit divergence tracker — render expected vs actual side by
     *  side. Null when the subtype isn't enabled for this integrator. */
    expected: {
        gross_fee_sats: number;
        platform_fee_sats: number;
        user_earned_sats: number;
        site_rebate_sats: number;
    } | null;
}

/**
 * Replay-verify a billable envelope against the integrator's current
 * price config. Re-runs computeFees() with the same inputs and
 * compares against the four-way split recorded on the envelope.
 *
 * Anyone — the integrator, a user, OC, an auditor — can run this
 * function and reach the same answer. The integrator-side replay is
 * what keeps OC honest: a divergence means OC's billing engine
 * computed differently than the published price config says it should
 * have, and the integrator can flag it on /audit.
 *
 * An event an agent fired (`is_agent`) is priced by its subtype's agent
 * override, as me.ochk.io priced it; one under a subtype that now refuses
 * agents is flagged `agent_refused`.
 *
 * For percent_of_amount-priced subtypes, the underlying payment
 * amount must be passed explicitly (it isn't stored on the envelope
 * top-level — only inside the context payload — so callers should
 * pass `envelope.context.payment_amount_sats`).
 *
 *   import { oc } from '@orangecheck/me-client';
 *
 *   const env = await fetch(`https://me.ochk.io/api/envelope/${id}`).then(r => r.json());
 *   // Your project's config and pay periods, by its key. A project can move
 *   // domains, so `env.site.domain` names where it was, not which project it is.
 *   const { config, pay_periods } = await fetch(
 *     `https://me.ochk.io/api/integrator/config?project_key=${PROJECT_KEY}`
 *   ).then(r => r.json());
 *   const result = oc.event.verify(env, config, undefined, { payPeriods: pay_periods });
 *   if (!result.ok) reportDivergence(result.issues);
 *
 * With `payPeriods`, an event billed while the project wasn't paying its
 * users is flagged `outside_pay_period`. A period that has started keeps its
 * start; its end can still move, never to before now, so the period that paid
 * an event is always still there.
 */
function verify(
    envelope: BillableEvent,
    config: IntegratorPriceConfig,
    payment_amount_sats?: number,
    opts: { payPeriods?: readonly PayPeriod[] } = {}
): VerifyEventResult {
    const issues: VerifyEventResult['issues'] = [];
    if (opts.payPeriods && !payingAt(opts.payPeriods, new Date(envelope.occurred_at)).paying) {
        issues.push({
            field: 'outside_pay_period',
            expected: null,
            actual: null,
            message: `billed at ${envelope.occurred_at}, when ${config.project_key} wasn't paying its users`,
        });
    }

    const eventCfg: IntegratorEventConfig | undefined = config.events[envelope.subtype];
    if (!eventCfg) {
        return {
            ok: false,
            expected: null,
            issues: [
                ...issues,
                {
                    field: 'subtype_unconfigured',
                    expected: null,
                    actual: null,
                    message: `subtype ${envelope.subtype} is not configured on integrator ${config.project_key}`,
                },
            ],
        };
    }
    if (!eventCfg.enabled) {
        return {
            ok: false,
            expected: null,
            issues: [
                ...issues,
                {
                    field: 'subtype_disabled',
                    expected: null,
                    actual: null,
                    message: `subtype ${envelope.subtype} is disabled on integrator ${config.project_key} but the envelope was billed`,
                },
            ],
        };
    }
    // Priced as me.ochk.io priced it: an agent's event by the agent override.
    const is_agent = envelope.is_agent === true;
    if (is_agent && eventCfg.agent?.refuse) {
        return {
            ok: false,
            expected: null,
            issues: [
                ...issues,
                {
                    field: 'agent_refused',
                    expected: null,
                    actual: null,
                    message: `subtype ${envelope.subtype} refuses agents on integrator ${config.project_key} but an agent's event was billed`,
                },
            ],
        };
    }
    if (
        sitePaysFor(eventCfg, is_agent).kind === 'percent_of_amount' &&
        payment_amount_sats == null
    ) {
        return {
            ok: false,
            expected: null,
            issues: [
                ...issues,
                {
                    field: 'percent_amount_missing',
                    expected: null,
                    actual: null,
                    message: `subtype ${envelope.subtype} is percent_of_amount-priced; payment_amount_sats is required to verify`,
                },
            ],
        };
    }

    const expected = computeFees(eventCfg, payment_amount_sats, { is_agent });

    if (envelope.gross_fee_sats !== expected.gross_fee_sats) {
        issues.push({
            field: 'gross_fee_sats',
            expected: expected.gross_fee_sats,
            actual: envelope.gross_fee_sats,
            message: `gross_fee_sats mismatch · expected ${expected.gross_fee_sats}, recorded ${envelope.gross_fee_sats}`,
        });
    }
    if (envelope.platform_fee_sats !== expected.platform_fee_sats) {
        issues.push({
            field: 'platform_fee_sats',
            expected: expected.platform_fee_sats,
            actual: envelope.platform_fee_sats,
            message: `platform_fee_sats mismatch · expected ${expected.platform_fee_sats}, recorded ${envelope.platform_fee_sats}`,
        });
    }
    if (envelope.user_earned_sats !== expected.user_earned_sats) {
        issues.push({
            field: 'user_earned_sats',
            expected: expected.user_earned_sats,
            actual: envelope.user_earned_sats,
            message: `user_earned_sats mismatch · expected ${expected.user_earned_sats}, recorded ${envelope.user_earned_sats}`,
        });
    }
    if (envelope.site_rebate_sats !== expected.site_rebate_sats) {
        issues.push({
            field: 'site_rebate_sats',
            expected: expected.site_rebate_sats,
            actual: envelope.site_rebate_sats,
            message: `site_rebate_sats mismatch · expected ${expected.site_rebate_sats}, recorded ${envelope.site_rebate_sats}`,
        });
    }

    return {
        ok: issues.length === 0,
        expected,
        issues,
    };
}

export const event = { fire, fireBatch, verify };
