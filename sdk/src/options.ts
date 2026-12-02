import type { IssueChallengeOptions } from './challenge';
import type { CheckParams } from './check';
import { checkKeyHolder } from './key-holder';
import type { ScoringConfig } from './scoring';
import type { VerifyOptions } from './types';

/** The options `check()` reads. */
const CHECK_OPTIONS: ReadonlySet<string> = new Set<keyof CheckParams>([
    'addr',
    'id',
    'identity',
    'minSats',
    'minDays',
    'relays',
    'verifyOptions',
]);

/** The options `verify()` reads. */
const VERIFY_OPTIONS: ReadonlySet<string> = new Set<keyof VerifyOptions>([
    'testMode',
    'demoMode',
    'expectedAud',
    'esploraMainnetBase',
    'esploraSignetBase',
    'esploraTestnetBase',
    'coverSats',
    'utxoKeepMs',
    'keyHolder',
]);

/**
 * Throw on a key the SDK does not read. Ignored, a misspelt `minSats` would
 * leave the threshold at 0, and a misspelt `expectedAud` would skip the
 * audience check.
 */
function refuseUnknown(where: string, opts: unknown, known: ReadonlySet<string>): void {
    if (opts === null || typeof opts !== 'object') {
        throw new TypeError(`@orangecheck/sdk: ${where} must be an object`);
    }
    const unknown = Object.keys(opts).filter((k) => !known.has(k));
    if (unknown.length > 0) {
        throw new TypeError(
            `@orangecheck/sdk: ${where}: unknown option ${unknown.join(', ')}. ` +
                `It reads only ${[...known].join(', ')}.`
        );
    }
    // Readers read opts.key, which follows the prototype: a known key must be the caller's own.
    const inherited = [...known].filter((k) => k in opts && !Object.prototype.hasOwnProperty.call(opts, k));
    if (inherited.length > 0) {
        throw new TypeError(`@orangecheck/sdk: ${where}: option ${inherited.join(', ')} is inherited, not set by the caller`);
    }
}

export function checkCheckParams(params: CheckParams): void {
    refuseUnknown('check()', params, CHECK_OPTIONS);
    if (params.verifyOptions !== undefined) checkVerifyOptions(params.verifyOptions, 'verifyOptions');
}

export function checkVerifyOptions(opts: VerifyOptions, where = 'verify()'): void {
    refuseUnknown(where, opts, VERIFY_OPTIONS);
    checkKeyHolder(opts, `@orangecheck/sdk: ${where}`);
}

/** The options `issueChallenge()` reads. */
const CHALLENGE_OPTIONS: ReadonlySet<string> = new Set<keyof IssueChallengeOptions>([
    'address',
    'ttlSeconds',
    'nonce',
    'audience',
    'purpose',
    'now',
]);

export function checkChallengeOptions(opts: IssueChallengeOptions): void {
    refuseUnknown('issueChallenge()', opts, CHALLENGE_OPTIONS);
}

/** The keys `computeScore()` reads from its config. */
const SCORING_OPTIONS: ReadonlySet<string> = new Set<keyof ScoringConfig>(['algorithm']);

export function checkScoringConfig(config: ScoringConfig): void {
    refuseUnknown('computeScore()', config, SCORING_OPTIONS);
}
