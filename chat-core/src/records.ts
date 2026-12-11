// Who a principal's kind-30078 records bind, from the records a relay holds:
// OC Lock's rule for a Bitcoin address (@orangecheck/lock-device), §8.6 for a
// did:oc. The caller looks the records up; these answer from them.

import { isDidOc } from '@orangecheck/auth-core/identifiers';
import {
    authorizedDevices,
    boundNostrKeys,
    verifyDeviceRecords,
    type NostrEvent,
    type ParsedDeviceEvent,
} from '@orangecheck/lock-device';

import type { IsBound } from './channel';
import { verifyNostrEvent } from './event';
import { judgeKeyHolder, type KeyHolderJudge } from './key-holder';
import {
    completeAnswers,
    meetsReadFloor,
    readFloor,
    readState,
    UnansweredReadError,
    type RelayAnswer,
    type VerifyBip322,
} from './read';
import { liveSessionDevices, sessionDeviceDtag, sessionKeysEverBound, type AuthHostKey } from './session';
import { btcBindingLive, sessionBindingRevoked, type Liveness, type VersionBinding } from './version-binding';

export { isDidOc };

/** The d-tag a Bitcoin address's device records are published under (OC Lock SPEC §3). */
export function addressDeviceDtag(address: string): string {
    return `oc-lock:device:${address}`;
}

/** The d-tag a principal's device records are published under: an address's, or a did:oc's session records. */
export function deviceDtag(principal: string): string {
    return isDidOc(principal) ? sessionDeviceDtag(principal) : addressDeviceDtag(principal);
}

/**
 * Every inbox key an address's verified records have bound, revoked ones too
 * (§8.3.1): an earlier channel version stands on its binding whatever became
 * of the key since. A device's own revocation replaces its bind record at the
 * relay, so for a device no bind record of which remains, the key that carried
 * its revocation counts. A revocation carried by a fresh key adds nothing.
 */
export function addressKeysEverBound(verified: readonly ParsedDeviceEvent[], now: Date = new Date()): string[] {
    const binds = verified.filter((p) => !p.revoked);
    const boundIds = new Set(binds.map((p) => p.device_id));
    const replaced = verified.filter((p) => p.revoked && !boundIds.has(p.device_id)).map((p) => p.nostrPubkey);
    return [...new Set([...authorizedDevices(binds, { now }).map((d) => d.nostrPubkey), ...replaced])];
}

/**
 * The kind-30078 records the relays hold under a principal's d-tag, and per relay
 * asked how it answered. A record seen on any relay counts. A conclusion that
 * rests on a record not being there needs the read floor (OC Lock SPEC §3.5,
 * `meetsReadFloor`): "bound now" and "live" (no revocation seen), and "not
 * bound". Below it those are not read. A relay counts toward the floor only when
 * it answered in full: its `state` is complete (a lookup that pages each relay
 * reports it), or it sent EOSE with a short page, which needs its `events` and
 * the `limit` the lookup asked for. An EOSE after a capped page is not a full
 * answer; with neither `state` nor counts, an EOSE is taken as one.
 */
export type RecordLookup = (principal: string) => Promise<{
    events: NostrEvent[];
    relayStatus: readonly RelayAnswer[];
    /** The page size the lookup asked each relay for, when it set one. */
    limit?: number;
}>;

export interface RecordReadOptions {
    /** The auth host's published keys, retired ones included (§8.6). Read only for a did:oc. */
    hostKeys: () => Promise<readonly AuthHostKey[]>;
    verifyBip322: VerifyBip322;
    /** The reader's clock. */
    now?: () => Date;
    /**
     * Optional (0.4.0, SPEC §0, OC Lock SPEC §3.5): a key-holder judge, such as
     * @orangecheck/keys `keyHolderJudge(...).judge`. A Bitcoin address's binds
     * are judged with no evidence, once per address: refused, they bind no key
     * and are not live; unread, the read has no answer, never a refusal. Every
     * read here inherits it: the directory, a post's author, a version's
     * binding and the step-up.
     */
    keyHolder?: KeyHolderJudge;
}

/** What the key-holder rule leaves of an address's binds: all, none, or no answer yet. */
export type BindsVerdict = 'accept' | 'refuse' | 'unread';

/**
 * `boundKeys` with the key-holder rule applied (SPEC §0): a Bitcoin address
 * that binds keys is judged with no evidence, once; refused, it binds none,
 * and unread, the read has no answer. A did:oc is not judged. For binding
 * reads that do not come from recordReads, such as a directory walk's.
 */
export function keyHolderBoundKeys(
    boundKeys: (address: string) => Promise<string[] | 'no-answer'>,
    verdict: (address: string) => Promise<BindsVerdict>
): (address: string) => Promise<string[] | 'no-answer'> {
    return async (address) => {
        const keys = await boundKeys(address);
        if (keys === 'no-answer' || keys.length === 0 || isDidOc(address)) return keys;
        const v = await verdict(address);
        return v === 'accept' ? keys : v === 'refuse' ? [] : 'no-answer';
    };
}

/** A judge's verdict on an address's binds, asked once per address. */
export function bindsVerdicts(judge: KeyHolderJudge): (address: string) => Promise<BindsVerdict> {
    const asked = new Map<string, Promise<BindsVerdict>>();
    return (address) => {
        if (!asked.has(address)) {
            asked.set(
                address,
                judgeKeyHolder(judge, address, {}).then((k) =>
                    k.status === 'refused' ? 'refuse' : k.status === 'unread' ? 'unread' : 'accept'
                )
            );
        }
        return asked.get(address)!;
    };
}

/** The binding reads a resolver needs, answered from looked-up records. */
export interface RecordReads {
    /** The keys a principal's records bind now, or 'no-answer' when the read is below the floor. */
    boundKeys(principal: string): Promise<string[] | 'no-answer'>;
    /** Throws UnansweredReadError when the read is below the floor: "bound now" and
     *  "not bound" both rest on what was not seen. */
    isBound: IsBound;
    /** 'unknown' when no relay answered in full. A read some relay answered that is below
     *  the floor, with no revocation seen, throws UnansweredReadError saying how it fell short. */
    liveness(b: VersionBinding): Promise<Liveness>;
    everBoundKeys(principal: string): Promise<{ keys: string[]; answered: boolean; floor: boolean }>;
}

/** How a read some relay answered fell below the read floor (OC Lock SPEC §3.5), in words. */
function shortOfFloor(status: readonly RelayAnswer[], limit?: number): string {
    const states = status.map((r) => readState(r, limit));
    const full = states.filter((s) => s === 'complete').length;
    const cut = states.filter((s) => s === 'cut_off').length;
    const answered = `${full} of ${status.length} relays answered in full`;
    if (cut === 0) return `${answered}, fewer than the read floor of ${readFloor(status.length)}`;
    return cut === 1
        ? `${answered} and 1 was cut off before the end of what it holds`
        : `${answered} and ${cut} were cut off before the end of what they hold`;
}

/** Binding reads over `lookup`, one lookup per principal for the life of the object. */
export function recordReads(lookup: RecordLookup, opts: RecordReadOptions): RecordReads {
    if (opts.keyHolder !== undefined && typeof opts.keyHolder !== 'function') {
        throw new TypeError('recordReads: keyHolder must be a function');
    }
    const now = () => (opts.now ? opts.now() : new Date());
    const holder = opts.keyHolder ? bindsVerdicts(opts.keyHolder) : async (): Promise<BindsVerdict> => 'accept';
    const looked = new Map<string, ReturnType<RecordLookup>>();
    const records = (p: string) => {
        if (!looked.has(p)) looked.set(p, lookup(p));
        return looked.get(p)!;
    };
    // What one read of a principal's records allows: anything it returned, once a
    // relay answered; what it did not return, only at the floor.
    const read = async (p: string) => {
        const { events, relayStatus, limit } = await records(p);
        return {
            events,
            answered: completeAnswers(relayStatus) > 0,
            floor: meetsReadFloor(relayStatus, limit),
            short: () => shortOfFloor(relayStatus, limit),
        };
    };
    const verified = async (address: string) => {
        const { events, answered, floor, short } = await read(address);
        return {
            answered,
            floor,
            short,
            verified: await verifyDeviceRecords(events, address, { verifyBip322: opts.verifyBip322 }),
        };
    };
    const sessionEvents = async (didOc: string) => {
        const { events, answered, floor, short } = await read(didOc);
        // Only records signed by the key they name count for anything (§8.6).
        return { answered, floor, short, events: events.filter(verifyNostrEvent) };
    };
    // Below the floor with no revocation seen: not read, and why.
    const unseenRevocation = (short: () => string): never => {
        throw new UnansweredReadError(`${short()}, so a revocation of this binding may not have been seen`);
    };
    // Which keys are bound now rests on no revocation being seen: the read must meet the floor.
    const boundBefore = async (principal: string): Promise<string[] | 'no-answer'> => {
        if (isDidOc(principal)) {
            const { events, floor } = await sessionEvents(principal);
            if (!floor) return 'no-answer';
            const keys = events.length > 0 ? await opts.hostKeys() : [];
            return liveSessionDevices(events, principal, keys).map((d) => d.nostrPubkey);
        }
        const v = await verified(principal);
        if (!v.floor) return 'no-answer';
        return boundNostrKeys(v.verified, { now: now() });
    };
    const boundKeys = keyHolderBoundKeys(boundBefore, holder);
    return {
        boundKeys,
        async isBound(pubkey, principal) {
            const keys = await boundKeys(principal);
            if (keys === 'no-answer') {
                const { answered, floor, short } = await read(principal);
                // At the floor, only the key holder can have left it unanswered.
                if (floor) throw new UnansweredReadError(`the key holder of ${principal} could not be read`);
                throw new UnansweredReadError(
                    answered
                        ? `${short()}, so a record that binds or revokes this key may not have been seen`
                        : undefined
                );
            }
            return keys.includes(pubkey);
        },
        // A revocation seen settles 'revoked' on any answer; 'live' rests on none being
        // seen, so it needs the floor.
        async liveness(b) {
            if (b.kind === 'btc') {
                const v = await verified(b.principal);
                if (!v.answered) return 'unknown';
                if (!btcBindingLive(b, v.verified, now())) return 'revoked';
                // A refused key holder leaves no bind live; an unread one, no answer.
                const h = await holder(b.principal);
                if (h !== 'accept') return h === 'refuse' ? 'revoked' : 'unknown';
                return v.floor ? 'live' : unseenRevocation(v.short);
            }
            const { events, answered, floor, short } = await sessionEvents(b.principal);
            if (!answered) return 'unknown';
            const keys = await opts.hostKeys();
            if (keys.length === 0) return 'unknown';
            if (sessionBindingRevoked(b, events, keys)) return 'revoked';
            return floor ? 'live' : unseenRevocation(short);
        },
        async everBoundKeys(principal) {
            if (isDidOc(principal)) {
                const { events, answered, floor } = await sessionEvents(principal);
                const keys = events.length > 0 ? await opts.hostKeys() : [];
                return { keys: sessionKeysEverBound(events, principal, keys), answered, floor };
            }
            const v = await verified(principal);
            return { keys: addressKeysEverBound(v.verified, now()), answered: v.answered, floor: v.floor };
        },
    };
}

/**
 * The Bitcoin address a session message's signing key steps up to (§8.6), or
 * null: of the addresses named by the OC Lock device records `nostrPk` itself
 * published (`authored`), the lexicographically smallest that binds it.
 */
export async function stepUpAddress(
    nostrPk: string,
    authored: readonly NostrEvent[],
    isBound: IsBound
): Promise<string | null> {
    const prefix = addressDeviceDtag('');
    const candidates = new Set<string>();
    for (const e of authored) {
        if (e.kind !== 30078 || e.pubkey !== nostrPk || !verifyNostrEvent(e)) continue;
        const d = e.tags.find((t) => t[0] === 'd')?.[1] ?? '';
        if (!d.startsWith(prefix)) continue;
        const address = d.slice(prefix.length);
        if (address && !isDidOc(address)) candidates.add(address);
    }
    for (const address of [...candidates].sort()) {
        if (await isBound(nostrPk, address)) return address;
    }
    return null;
}
