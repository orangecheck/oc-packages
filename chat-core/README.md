# @orangecheck/chat-core

Verify the public artifacts of [OC Chat](https://github.com/orangecheck/oc-chat-protocol)
(0.4.0), a mode of OC Lock: channel descriptors and their governance chain
(kind 30110), channel posts and the write gate (kind 30111), directory handles
(kind 30114) and `did:oc` session devices.

Every read a verdict needs is passed in: relay queries, device records, the
auth host's keys, chain state and a BIP-322 verifier. The same rules run in a
browser, in a relay's write gate and in a terminal. `@orangecheck/chat-core/io`
has an Esplora reader for the utxo-floor write proof.

This package verifies. It does not build, sign or publish events, and it
does not open direct messages.

## Install

```
npm i @orangecheck/chat-core
```

## Usage

```ts
import { verifySignature } from '@orangecheck/bip322';
import { readChannelVersions, recordReads, resolveChannelChain } from '@orangecheck/chat-core';

const verifyBip322 = ({ address, message, signature }) => verifySignature(address, message, signature);
const reads = recordReads(lookupDeviceRecords, { hostKeys: loadAuthHostKeys, verifyBip322 });
const { events } = await readChannelVersions(channelId, { query, everBoundKeys: reads.everBoundKeys });
const channel = await resolveChannelChain(events, channelId, { ...reads, hostKeys: loadAuthHostKeys, verifyBip322 });
```

`lookupDeviceRecords(principal)` returns the kind-30078 records under the
principal's d-tag (`deviceDtag(principal)`) and, per relay asked, whether it
finished answering (`relayStatus`). `query(filter)` makes one relay request,
the filter sent as given (`since` and `until` included). A
read that got no answer throws `UnansweredReadError`; a verifier never reads
silence as "no".

Each read is paged with `until` to its end on every relay (nostr-core
`readPages`), so a relay that caps a page below the 500 asked is read past its
cap. Pass `maxLimit: relayMaxLimit` (from `@orangecheck/nostr-core`) to count a
relay whose NIP-11 document declares a page under 100 as cut off.

`floorMet` says whether every read met the read floor (below). A read
anyone can publish into (the open read, the legacy d-tag, the walk back) that a
bound or a second holding more than a page stopped is `truncated`, and meets
the floor when each REQ it made did: the role holders' key reads find what it
did not reach, and `incomplete` says when one of those stopped at its bound.
Every other read meets the floor only on the relays read to its end, so a relay
that stops partway through a role holder's key read leaves it unmet.

A directory relay that answered and was cut off leaves a handle
`E_DIR_UNRESOLVED`. Only one that sent nothing is not answering, and only then is
the public read the walk itself (§8.2.6).

### Relay floor and write quorum (OC Lock SPEC §3.3, §3.5)

OC Lock SPEC §3.3 sets the write quorum and §3.5 the read floor for device
records and revocations. OC Attest KEY-HOLDER §7 sets its own floor for key
records, which carry a write quorum of their own (Lock SPEC §3.5). OC Chat's
spec names no floor of its own, and chat-core counts its channel-version reads
as Lock counts device records.

A record is on whichever relays its publisher reached, so an answer that rests
on something not being there ("live", "bound now", "not bound", "no newer
version") is drawn only from a read that met the floor: `readFloor(asked)`, which
is `asked - WRITE_QUORUM + 1`, at least 1. What a read returned needs one relay. A binding or revocation write
counts as published only once `WRITE_QUORUM` (2) relays of the reference set
readers ask hold it; a relay outside that set counts for nothing. For device
records and revocations that set is `DEVICE_RECORD_RELAYS`, nostr-core's five
`DEFAULT_RELAYS` that OC Lock and OC Vault count over (floor 4 of 5); for OC
Chat's channel versions it is `CHAT_RELAYS` (floor 3 of 4).
`publishToQuorum` writes to the given relays and the reference set, counts a
reference relay on its OK or, given `readBack`, only once it serves the write
back, and retries until then, or reports "not yet published".
The two together are what make a revocation hold: the floor plus the quorum
exceeds the relays asked, so a revocation is missed only when every relay that
sent OK for it is silent in the same read, and that read does not meet the
floor. Neither rule alone is enough. The floor also applies to the reads that
find a channel's role holders' keys, so no key that signs a newer version is
missed.

From a shell, `oc chat verify` in [`@orangecheck/cli`](https://www.npmjs.com/package/@orangecheck/cli)
runs these checks against live relays and the chain.

### Key holders (optional, OC Chat 0.7.0)

Pass `keyHolder`, a judge such as `@orangecheck/keys` `keyHolderJudge(...).judge`,
to `recordReads`, and every binding read applies OC Attest KEY-HOLDER.md §8 as OC
Lock SPEC §3.5 does (SPEC §0): a Bitcoin address that binds keys is judged once,
with no evidence. Refused, it binds no key and no version it bound is live;
unread, the read has no answer (`'no-answer'`, `'unknown'`, `UnansweredReadError`),
never a refusal, and a channel resting on it is not resolved to an earlier version.
The directory, a post's author, a version's binding and the step-up all inherit
it; `keyHolderBoundKeys` applies it to binding reads that do not come from
`recordReads`. `verifyPost` and `checkWritePolicy` take `keyHolder` too, and judge
a `utxo-floor` post's `control_sig` with `madeAfter` its anchor block (§8.3.3 (5)):
refused, `E_CHAN_FLOOR`; unread, `UnansweredReadError`. `verifyChannelPosts`
judges every post's `control_sig` in one call where the judge carries
`judgeMany`, as keys' does. `recordReads` still judges each address in its own
call, as resolution finds it. A `did:oc` is not judged.
Without `keyHolder`, never report key holders as checked.

## Conformance

The tests run the spec's vectors `vc07`, `vc08`, `vc14`–`vc20` and `vc26` from an
`oc-chat-protocol` checkout (`OC_CHAT_VECTORS_DIR`). In CI a missing checkout
fails the build. The directory walk itself is `@orangecheck/lock-core/directory`,
which runs `vc22`–`vc25`.

## Trust anchors

- A `did:oc` session device is bound only by the vouch of the auth host,
  ochk.io, a named trust anchor. That tier is not offline-verifiable and carries
  no Bitcoin claim.
- The reference deployment's directory relay is `wss://relay.ochk.io`
  (`DIRECTORY_RELAYS`), an availability anchor: it can withhold a claim, never
  reorder or forge one.

## License

MIT
