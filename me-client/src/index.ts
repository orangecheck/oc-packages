/**
 * The main entry: the `oc.*` namespaces (events, config, webhooks, payments)
 * and every type, with no React. Verifying sign-in on your server is in
 * [`@orangecheck/me-client/server`](/sdk/me-client/server/README), and the sign-in popup is
 * in [`@orangecheck/me-client/popup`](/sdk/me-client/popup/README).
 *
 * @packageDocumentation
 */

/**
 * @orangecheck/me-client
 *
 * Client for me.ochk.io. Verify orangecheck sign-in on your server, let in
 * only backed accounts if you choose, and, while you pay your users, report
 * the events that earn them sats.
 *
 * Three entry points for three audiences:
 *
 *   import { ... } from '@orangecheck/me-client'         // events, config,
 *                                                          webhooks (no React)
 *   import { ... } from '@orangecheck/me-client/server'  // server-side
 *                                                          verification
 *                                                          (Next.js, Express,
 *                                                           Hono — all without
 *                                                           env vars or JWK
 *                                                           handling)
 *   import { signInWithOc } from '@orangecheck/me-client/popup'
 *                                                       // browser-only popup
 *                                                          orchestrator
 *
 * Server-side verification example:
 *
 *   // pages/api/me.ts
 *   import { withOcAuth } from '@orangecheck/me-client/server';
 *
 *   export default withOcAuth(async (req, res) => {
 *     if (!req.ocSession) return res.status(401).json({ ok: false });
 *     res.status(200).json({ address: req.ocSession.did_oc });
 *   });
 *
 * Popup signin example:
 *
 *   import { signInWithOc } from '@orangecheck/me-client/popup';
 *
 *   button.addEventListener('click', async () => {
 *     const result = await signInWithOc();
 *     if (!result) return; // user cancelled
 *     localStorage.setItem('oc-token', result.token);
 *     location.assign('/dashboard');
 *   });
 */


export { session, onTelemetry } from './session';
export { payment } from './payment';
export { event } from './event';
export type {
    BatchEventResult,
    BatchRejectCode,
    FireBatchResponse,
    FireEventOptions,
    FireEventResult,
    VerifyEventResult,
} from './event';
export { payingAt } from './pay-periods';
export type { PayPeriod, PayingState } from './pay-periods';
export { config } from './config';
export { webhook } from './webhook';
export type { OcPublicJwk, VerifyOptions, VerifyResult } from './webhook';
export { federations } from './federations';
export { scope, parseTrustAttestationCount, SCOPE_IDS } from './scope';
export type {
    Scope,
    GrantedOptions,
    GrantedResult,
    RequestOptions,
    TrustAttestationCount,
} from './scope';
export { family } from './family';
// The words for an optional Connect consent box, for a site's own sign-up form.
export { CONNECT_CONSENT_LABEL, CONNECT_CONSENT_BLURB } from './connect-consent';
// The command line's scopes and their words, for a page that lists command-line sign-ins.
export { CLI_SCOPES, CLI_SCOPE_WORDS, cliScopeWords, type CliScope } from './cli-scopes';
export { safeReturnPath } from './return-path';
export type { FamilyVerb, FamilyScopesOptions, FamilyScopesResult } from './family';
export {
    identity,
    verifyActivityAttestation,
    refreshEnvelopeJwks,
} from './identity';
export {
    balance,
    verifyBalanceStatement,
    statementMatchesLedger,
    BALANCE_STATEMENT_TEXT,
} from './balance';
export type {
    BalanceStatement,
    BalanceStatementRefusal,
    BalanceStatementResult,
    BalanceStatementV1,
    BalanceStatementV2,
    LedgerExportLike,
    StatementIdentityKey,
    WrappedBalanceStatement,
} from './balance';
export type {
    ActivityAttestation,
    ActivityAttestationBundle,
    ActivityVerifyCheck,
    ActivityVerifyResult,
    VerifyActivityOptions,
} from './identity';
export {
    setOrigin,
    getOrigin,
    setBearerToken,
    getBearerToken,
    clearBearerToken,
    MeClientError,
    withRateLimitRetry,
} from './transport';
export type { WithRateLimitRetryOptions } from './transport';

export {
    PLATFORM_FEE_POLICY,
    MIN_INTEGRATOR_PRICE_SATS,
    MAX_DROP_WINDOW_DAYS,
    computeFees,
    validateIntegratorConfig,
    isEventClass,
    isInheritedName,
    CUSTOM_EVENT_KEY_RE,
} from './types';

export type {
    EventClass,
    EventSubtype,
    EventKey,
    ClassASubtype,
    ClassBSubtype,
    ClassCSubtype,
    AttestTier,
    SiteFeeShape,
    AgentClassOverride,
    IntegratorEventConfig,
    IntegratorPriceConfig,
    ComputedFees,
    ValidationResult,
    BillableEvent,
    DropCadence,
    DropScheduleSummary,
    DropResponseBlock,
    WebhookPayload,
    SystemWebhookPayload,
    DropClosedWebhookPayload,
    FederationSuccessor,
    FederationMigratingWebhookPayload,
    FederationMigrationCancelledWebhookPayload,
    WebhookHeaders,
    Session,
    SessionPolicy,
    SignInOptions,
    PaymentAuthorizeOptions,
    PaymentResult,
    TelemetryEvent,
    Federation,
    FederationStatus,
    SigningMethod,
} from './types';

export {
    EVENT_SUBTYPES,
    ALL_EVENT_SUBTYPES,
    subtypesForClass,
    type EventSubtypeMetadata,
} from './subtypes';

export {
    ARCHETYPE_TEMPLATES,
    fromTemplate as configFromTemplate,
    getArchetypeTemplate,
    type ArchetypeTemplate,
    type IntegratorArchetype,
} from './templates';

import { session } from './session';
import { payment } from './payment';
import { event } from './event';
import { config } from './config';
import { webhook } from './webhook';
import { federations } from './federations';
import { scope } from './scope';
import { family } from './family';
import { identity } from './identity';
import { balance } from './balance';

/** Convenience namespace mirroring the public API surface in /integrate
 *  code samples — `oc.session.create()`, `oc.payment.authorize()`,
 *  `oc.event.fire()`, `oc.config.validate()`, `oc.webhook.verify()`,
 *  `oc.federations.live()`, `oc.scope.granted()` / `oc.scope.request()`,
 *  `oc.family.scopes()`, `oc.identity.verifyActivityAttestation()`,
 *  `oc.balance.verifyBalanceStatement()`. */
export const oc = {
    session,
    payment,
    event,
    config,
    webhook,
    federations,
    scope,
    family,
    identity,
    balance,
};
