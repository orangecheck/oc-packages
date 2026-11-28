// The opener's two texts (README §7): the job ochk.io signs with its handover key and the opener
// checks against its pin, and each call the opener signs with its own key and ochk.io checks
// against its pin. Both are Ed25519 (RFC 8032) over the text's UTF-8.
import { sha256 } from '@noble/hashes/sha2';

import { toHex, utf8 } from './bytes';

/** The first line of a job's text. */
export const JOB_TEXT_V1 = 'oc-keys:job:v1';
/** The first line of an opener call's text. */
export const OPENER_REQUEST_V1 = 'oc-key-opener:request:v1';

/** A job's fields, as ochk.io serves them beside `v`, `kid` and `sig`. */
export interface OpenerJobFields {
    handover_id: string;
    takeover_id: string;
    did_oc: string;
    address: string;
    /** The signed binding envelope, exactly as stored. */
    binding: string;
    binding_id: string;
    /** The custody seal, as the key row holds it. */
    sealed: { kid: string; enc: string; ct: string };
    frame_key: string;
    not_after: string;
}

/** The text a job's signature covers: LF lines, the binding by its SHA-256, one final LF. */
export function jobText(kid: string, j: OpenerJobFields): string {
    return [
        JOB_TEXT_V1,
        `kid: ${kid}`,
        `handover_id: ${j.handover_id}`,
        `takeover_id: ${j.takeover_id}`,
        `did_oc: ${j.did_oc}`,
        `address: ${j.address}`,
        `binding_id: ${j.binding_id}`,
        `binding_sha256: ${toHex(sha256(utf8(j.binding)))}`,
        `seal_kid: ${j.sealed.kid}`,
        `enc: ${j.sealed.enc}`,
        `ct: ${j.sealed.ct}`,
        `frame_key: ${j.frame_key}`,
        `not_after: ${j.not_after}`,
        '',
    ].join('\n');
}

/** The first line of a re-seal job's text. */
export const RESEAL_TEXT_V1 = 'oc-keys:reseal:v1';

/** A re-seal job's fields, as ochk.io serves them beside `v`, `kid` and `sig`. */
export interface ResealJobFields {
    reseal_id: string;
    did_oc: string;
    address: string;
    /** The signed binding envelope, exactly as stored. */
    binding: string;
    binding_id: string;
    /** The custody seal to open, as the key row holds it. */
    sealed: { kid: string; enc: string; ct: string };
    /** The kid of the seal key to seal I to again. The opener seals only to a kid it pins. */
    to_kid: string;
    not_after: string;
}

/** The text a re-seal job's signature covers: as a job's, with to_kid in place of the frame key. */
export function resealJobText(kid: string, j: ResealJobFields): string {
    return [
        RESEAL_TEXT_V1,
        `kid: ${kid}`,
        `reseal_id: ${j.reseal_id}`,
        `did_oc: ${j.did_oc}`,
        `address: ${j.address}`,
        `binding_id: ${j.binding_id}`,
        `binding_sha256: ${toHex(sha256(utf8(j.binding)))}`,
        `seal_kid: ${j.sealed.kid}`,
        `enc: ${j.sealed.enc}`,
        `ct: ${j.sealed.ct}`,
        `to_kid: ${j.to_kid}`,
        `not_after: ${j.not_after}`,
        '',
    ].join('\n');
}

/** The text an opener call's signature covers: its kid, method, path, time and the body's exact bytes by their SHA-256. */
export function requestText(kid: string, method: string, path: string, ts: string, body: Uint8Array): string {
    return [OPENER_REQUEST_V1, kid, method, path, ts, toHex(sha256(body)), ''].join('\n');
}
