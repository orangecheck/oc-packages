import type { CustodySealKey, ResealJobFields } from '../src/index';

import { describe, expect, it } from 'vitest';

import * as root from '../src/index';
import * as read from '../src/read';
import * as page from '../src/page';
import * as rule from '../src/rule';
import * as host from '../src/host';

// Every runtime export of the package root, so one dropped or added shows here, not first in a consumer.
const ROOT = [
    'ANCHOR_DIGEST_TAG',
    'AUTHORIZE_AUDIENCE',
    'AUTHORIZE_HEADER',
    'AUTHORIZE_OPERATIONS',
    'CUSTODIAL_TRUST',
    'CUSTODY_SEAL_INFO',
    'D_TAG_PREFIX',
    'FINISH_CHALLENGE_MIN',
    'FRAME_ROUTES',
    'HANDOVER_INFO',
    'IDENTITY_PATH',
    'ISSUER_TAG',
    'JOB_TEXT_V1',
    'NOSTR_PATH',
    'OPENER_REQUEST_V1',
    'PRF_SALT',
    'RESEAL_TEXT_V1',
    'RETIRE_REASONS',
    'ROTATE_DEPTHS',
    'SINCE_DEPTH',
    'TAKEOVER_TRUST',
    'TICKET_HEADER',
    'WALLET_ACCOUNT_PATH',
    'WALLET_LINK_ACK',
    'addressSigned',
    'anchorDigest',
    'answeredState',
    'attemptPath',
    'authorizeSign',
    'authorizeText',
    'bindingRecord',
    'bundleAad',
    'checkAuthorize',
    'copyRequest',
    'countersignTakeover',
    'custodySealAad',
    'deriveIdentity',
    'deriveWallet',
    'fedimintClientSecret',
    'fedimintRootSecret',
    'finishRequest',
    'forgetFrameKey',
    'fromB64url',
    'fromHex',
    'handoverAad',
    'handoverRequest',
    'handoversReached',
    'identityKeys',
    'identitySign',
    'identitySigns',
    'isDidOc',
    'isLockBundle',
    'isLockedKeyCopy',
    'isMainnetP2wpkh',
    'isRotateDepth',
    'issueCustodialBinding',
    'issueRetire',
    'issuerRecord',
    'issuerSign',
    'jobText',
    'judgeSignature',
    'judgeWalletLink',
    'keyHolderJudge',
    'leaveBody',
    'lockAad',
    'lockBundle',
    'lockFinishRequest',
    'lockKeyWithPasskey',
    'lockWithPasskey',
    'lockWithPhrase',
    'makeBundleKey',
    'mnemonicToSecret',
    'newFrameKey',
    'openBundle',
    'openCustodySeal',
    'openHandover',
    'openWithPasskey',
    'openWithPhrase',
    'p2wpkhAddress',
    'parseRecord',
    'passkeyKek',
    'phraseFinishRequest',
    'phraseKek',
    'possessionSign',
    'publicationTags',
    'randomSecret',
    'readAttempt',
    'readBack',
    'readFinished',
    'readHandoverPoll',
    'readLockChange',
    'readLockFinished',
    'readSignInCode',
    'readSignInOptions',
    'readSignStart',
    'readStoredCopy',
    'reasonWord',
    'recordId',
    'recordText',
    'requestText',
    'resealJobText',
    'resolveIssuers',
    'resolveKeyHolder',
    'resolveWalletLink',
    'retireRecord',
    'rotateFinishRequest',
    'rotateLock',
    'rotationCommit',
    'rotationSign',
    'sameCopy',
    'sealCustody',
    'sealHandover',
    'secretToMnemonic',
    'signFor',
    'signInOptionsRequest',
    'signInVerifyRequest',
    'signTakeover',
    'signable',
    'takeoverRecord',
    'toB64url',
    'toHex',
    'verifyRecord',
    'verifyWalletRecord',
    'walletKey',
    'walletLinkRecord',
    'walletLinkSign',
    'walletUnlinkRecord',
    'walletUnlinkSign',
];

describe('the package root', () => {
    it('exports exactly this list, and no seal that takes a fixed ephemeral key', () => {
        expect(Object.keys(root).sort()).toEqual(ROOT);
        expect(root).not.toHaveProperty('sealCustodyWith');
        expect(root).not.toHaveProperty('sealHandoverWith');
        expect([root.sealCustody.length, root.sealHandover.length]).toEqual([3, 2]);
        expect(root.RESEAL_TEXT_V1).toBe('oc-keys:reseal:v1');
    });

    it('keeps the relay read off the root: @orangecheck/keys/read exports exactly this list', () => {
        expect(root).not.toHaveProperty('relayJudge');
        expect(Object.keys(read).sort()).toEqual(['PROCESS_POOL_IDLE_MS', 'TAG_HEADER_READS', 'WRITE_QUORUM', 'readFloor', 'relayJudge']);
    });

    it('keeps the host rule off the root: @orangecheck/keys/rule exports exactly this list', () => {
        expect(root).not.toHaveProperty('ruledJudge');
        expect(Object.keys(rule).sort()).toEqual(['KEY_HOLDER_REFUSALS', 'keyHolderRule', 'ruledJudge']);
    });

    it('keeps the site judge off the root: @orangecheck/keys/host exports exactly this list', () => {
        expect(root).not.toHaveProperty('hostKeyHolder');
        expect(Object.keys(host).sort()).toEqual(['HEADER_READ_MS', 'hostKeyHolder']);
    });

    it('keeps the window request off the root: @orangecheck/keys/page exports exactly this list', () => {
        expect(Object.keys(page).sort()).toEqual([
            'KEYS_PROTOCOL',
            'KEYS_WINDOW_FEATURES',
            'KEYS_WINDOW_NAME',
            'SIGN_PASSED_REASONS',
            'SIGN_PURPOSES',
            'SIGN_REFUSALS',
            'SIGN_STEPS',
            'connectFrame',
            'isFrameReady',
            'mayAsk',
            'openKeysWindow',
            'readFrameMessage',
            'readSignAnswer',
            'readSignRequest',
            'signRequest',
            'watchClosed',
        ]);
        expect(root).not.toHaveProperty('signRequest');
    });

    it('exports the re-seal types', () => {
        const key: CustodySealKey = { kid: 'kx-2', publicKey: new Uint8Array(32) };
        const job: Pick<ResealJobFields, 'to_kid'> = { to_kid: key.kid };
        expect(job.to_kid).toBe('kx-2');
    });
});
