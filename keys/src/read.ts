// @orangecheck/keys/read: keyHolderJudge over the relays a verifier asks and its own header chain (README §5). Its
// relay and OpenTimestamps code stays off the package's main entry.
import { keyHolderJudge, type KeyHolderJudges } from './judge';
import { relaySource, type RelaySourceOptions } from './relay-source';

export { PROCESS_POOL_IDLE_MS, readFloor, TAG_HEADER_READS, WRITE_QUORUM } from './relay-source';
export type { RelaySourceOptions as RelayJudgeOptions } from './relay-source';

/**
 * keyHolderJudge for `issuer`, reading each tag from `relays` (nostr-core's
 * DEFAULT_RELAYS, where ochk.io publishes) and checking every proof and since
 * block on `headers`, the verifier's own header chain. One made at startup
 * serves every verification: each call reads afresh and keeps nothing after.
 */
export function relayJudge(o: RelaySourceOptions): KeyHolderJudges {
    return keyHolderJudge({ issuer: o.issuer, ...relaySource(o) });
}
