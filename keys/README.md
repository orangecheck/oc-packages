# @orangecheck/keys

**0.1.1, the first release.** The reference implementation and vectors for
an account's own keys: the two secrets, what each one derives, the lock that
keeps them, the public records that say who holds the identity key, and the
handover of a custodial key to its user. The normative text will move to a
spec repo; until then this file is it, and the section numbers below are the
ones the source comments cite.

## §1 Two secrets

Every account has two 32-byte random secrets. Neither is derived from
anything, a passkey included.

| | made by | what it is for |
|---|---|---|
| **I**, identity | the server (custodial) or the browser | the identity address and the Nostr key |
| **W**, wallet | the browser, only | money: an on-chain wallet and the Fedimint client |

They are two separate draws, and the lock refuses `W = I`. orangecheck may
have held I (every account that starts without a passkey), and its deletion
cannot be proved, so no money ever sits under a key derived from I.

**The identity address is never funded.** It is a mainnet address anyone can
pay, and while orangecheck holds I it can spend whatever lands there. Nothing
pays it, and no page shows it as a place to receive money: coins go under W,
or to a wallet linked to the identity (§6).

## §2 Derivation

Each secret is read as BIP-39 entropy: 24 English words, empty passphrase,
then BIP-32. Any standard wallet rebuilds every key from the words.

**From I**

- Identity address: BIP-84, `m/84'/0'/0'/0/0`, P2WPKH, always mainnet (`bc1q…`).
- Nostr key: NIP-06, `m/44'/1237'/0'/0/0`, x-only (BIP-340).

**From W**

- On-chain wallet: BIP-84 account `m/84'/0'/0'` on mainnet, `m/84'/1'/0'` on
  every test network; receive chain 0, change chain 1. The account key is
  exported with the plain BIP-32 version (`xpub` / `tpub`); a wallet that
  wants SLIP-132 (`zpub`) re-encodes the same key.
- Fedimint client root, as fedimint v0.13.0 (`264ebf22`) builds it:
  - `Bip39RootSecretStrategy::to_root_secret` (`fedimint-bip39/src/lib.rs:21`):
    `DerivableSecret::new_root(seed, b"Fedimint Client Salt")`, where `seed` is
    the BIP-39 seed of W's words with the empty passphrase. That is an
    HKDF-SHA512 extract; its 64-byte PRK is the root.
  - Per federation, `RootSecret::StandardDoubleDerive`
    (`fedimint-client/src/client/builder.rs:113`) calls
    `get_default_client_secret` (`fedimint-client-module/src/secret.rs:116`):
    `root.child_key(0).federation_key(id).child_key(0).child_key(0)`
    (`crypto/derive-secret/src/lib.rs`). Each step is
    `HMAC-SHA512(prk, info || 0x01)`, with info `"childkey" || u64be(n)` for a
    child and `id[0..8] || u64be(0)` for a federation.

**Why P2WPKH, not P2TR.** Every BIP-322 verifier in the family accepts both:
`@orangecheck/bip322` (`bip322/src/index.ts:268` and `:283`), the wallet
adapter (`wallet-adapter/src/sign.ts:262` picks the payment type from the
address) and the Python SDK (`sdk-py/orangecheck/verify_sig.py:295` and
`:297`). P2WPKH wins on the rest. Its BIP-322 signature is deterministic
(RFC 6979), so vectors are byte-exact. More outside verifiers and wallets
check it. And BIP-84 is the path most wallets restore from a phrase by
default, so the 24 words of I find the identity address there.

## §3 The lock

Every unlock method opens the same pair {I, W}. In v1 each passkey's copy
holds the pair; in v2 one bundle holds it under an account key K, and each
passkey's copy holds K (below). ochk.io stores the copies and the bundle and
cannot open any of them.

- **PRF input.** One global value for every passkey:
  `SHA-256("oc-keys/v1 prf")`, asked for at create and at get.
- **Passkey copy.** `KEK = HKDF-SHA256(ikm = PRF output, salt = empty,
  info = "oc-keys/v1 passkey kek", 32)`. The plaintext is `I || W` (64 bytes).
- **Phrase copy.** The recovery phrase is W's own 24 words. A copy of I is
  locked under `KEK = HKDF-SHA256(ikm = W, salt = empty,
  info = "oc-keys/v1 phrase kek", 32)`; the plaintext is `I` (32 bytes).
  The phrase is offered, never required.
- **Cipher.** AES-256-GCM, a fresh random 12-byte nonce for every copy, a
  16-byte tag.
- **Additional data.** LF-separated lines with one final LF, rebuilt from the
  copy's own fields, so changing any of them stops the copy opening:

  ```
  oc-keys:lock:v1
  method: passkey
  did_oc: did:oc:<32 hex>
  credential_id: <unpadded base64url>   (passkey copies only)
  address: <the identity address>
  ```

A copy is this JSON object, with exactly these keys:

```json
{ "v": 1, "method": "passkey", "did_oc": "did:oc:…", "credential_id": "…",
  "address": "bc1q…", "nonce": "<12 bytes, base64url>", "ciphertext": "<base64url>" }
```

Opening checks, in order, and stops at the first failure:
1. the shape: version 1, the method's exact key set, a well-formed did:oc,
   a lowercase mainnet P2WPKH address, a 12-byte nonce, canonical unpadded
   base64url (`malformed`);
2. AES-GCM under the additional data (`lock_open_failed`);
3. I derives the copy's `address` (`bundle_address_mismatch`).

The phrase is read first: 24 valid words with a good checksum, or
`phrase_invalid`.

**Lock v2.** A new W must not need every passkey, so v2 puts one key between
them (`makeBundleKey`, `lockBundle`, `lockKeyWithPasskey`):

- **K**, the account's bundle key: 32 random bytes made in the frame, named by
  `kid`, a random 16 bytes in unpadded base64url. K never leaves the frame.
- **The bundle**, one per account: `I || W` under K, AES-256-GCM with a fresh
  nonce, over this additional data:

  ```
  oc-keys:bundle:v2
  did_oc: did:oc:<32 hex>
  address: <the identity address>
  kid: <unpadded base64url of 16 bytes>
  ```

  It is `{ "v": 2, "did_oc", "address", "kid", "nonce", "ciphertext" }`, exactly.
- **A v2 passkey copy** holds K under the same passkey KEK as v1. Its
  additional data is v1's lines under a v2 header, then the kid:

  ```
  oc-keys:lock:v2
  method: passkey
  did_oc: did:oc:<32 hex>
  credential_id: <unpadded base64url>
  address: <the identity address>
  kid: <the bundle's kid>
  ```

  It is `{ "v": 2, "method": "passkey", "did_oc", "credential_id", "address",
  "kid", "nonce", "ciphertext" }`, exactly. `lockKeyWithPasskey` refuses a K
  that does not open the bundle it names.
- **The phrase copy does not change.** It is I under W's phrase key, as in v1,
  and the words never reveal K.

`openWithPasskey(copy, prfOutput, bundle)` opens either version: a v1 copy to
{I, W}, and a v2 copy to K and then, with K, the bundle. A v2 open checks, in
order, and stops at the first failure:
1. both shapes, so a v2 copy with no bundle is `malformed`;
2. the copy and the bundle name one did_oc, address and kid (`bundle_mismatch`);
3. the copy under the passkey's KEK, then the bundle under K (`lock_open_failed`);
4. I derives the address (`bundle_address_mismatch`).

It also hands back K, which the frame needs to wrap K under another passkey.
Readers accept v1 forever.

An account's passkey copies are one version: all v1 while it has no bundle,
and all v2 of the bundle's K once it has one. From v2 a takeover writes K, the
bundle and a v2 copy. On an account with no bundle an added passkey still gets
a v1 copy: a v1 unlock never reads K, so a v2 copy beside v1 ones would leave
the next add with no K to wrap. The first rotation makes K there, and deletes
every v1 copy.

**Replacing W** (`wallet_rotate`). One change replaces what a seen phrase, or
a passkey the holder did not add, may have read. ochk.io fixes its depth
(`ROTATE_DEPTHS`) when it issues the change's ticket:

| depth | the frame (`rotateLock`) | ochk.io's commit (`rotationCommit`) |
|---|---|---|
| `new_words` | a new W under the same K, or under a first K on an account with no bundle | stores the bundle; keeps every v2 copy of the same K and stores those sent; deletes every v1 copy and the phrase copy; clears `phrase_removed_at` |
| `new_lock` | a new W under a new K | stores the bundle and the copies sent; deletes every other copy and the phrase copy; clears `phrase_removed_at` |
| `restore` | the same I and W, opened with the 24 words, under a new K | stores the bundle and the copies sent, the new passkey's among them; deletes every other copy; keeps the phrase copy and `phrase_removed_at` |

The frame wraps the new K under each passkey that keeps a copy: the one that
unlocked, or on a restore the new one, and any other the holder unlocks in the
same window. `rotationCommit` takes ochk.io's own depth, account and lock
state, and only the finish's bundle and copies from the frame. It checks, in
order, and stops at the first failure:
1. a v2 bundle of this account, and a list of v2 copies of it, each under its
   own credential id and the bundle's kid, each passkey at most once; a new
   passkey named on a restore and only there (`malformed`);
2. new words keeps the account's K or makes its first; a new lock and a
   restore make another (`depth_mismatch`);
3. a restore has a phrase copy to have opened (`no_phrase`);
4. each copy is for a passkey of the account, or a restore's new one
   (`unknown_credential`);
5. at least one passkey opens the new bundle, and on a restore the new one
   does (`last_way_in`).

**Lock domain.** The PRF input and the additional data assume the lock runs
on the key frame's own host (keys.ochk.app), not ochk.io. A passkey's PRF
output is bound to the RP ID it was made under, so a passkey made for another
host gives another output and opens nothing.

**Changing the lock** (KEY-HOLDER §3.2). Once the person holds the key,
adding or removing a passkey, storing the phrase copy and replacing W each need a BIP-322
signature by the identity address over this text, made in the key frame,
beside the session (`authorizeText`, `authorizeSign`):

```
oc-keys:authorize:v1
did_oc: did:oc:<32 hex>
address: <the identity address>
operation: add_passkey | remove_passkey | phrase_copy | wallet_rotate
credential_id: <unpadded base64url> | -
nonce: <ochk.io's challenge, 64 hex>
audience: ochk.io
```

`credential_id` names the passkey added or removed, and is `-` for the phrase
copy and for a rotation, which writes several copies that ochk.io checks
against the change. A rotation's depth is fixed on the change at its ticket,
so the signed nonce covers it. ochk.io checks it with `checkAuthorize`, from its own values and the
signature alone, in order, stopping at the first failure:
1. every field as the text carries it, and a signature (`malformed`);
2. the address's key holder: records that are refused, a read short of the
   floor that does not give the user's key, or a binding or takeover no term
   holds, which leaves a live signature unread (`holder_unresolved`), or
   anything but `holder: user` under this did:oc (`not_user_held`). A partial
   read that gives the user's key (§4) passes;
3. a signature by the address over exactly that text (`sig_invalid`).

It then accepts each nonce once and never removes the last passkey. The
header is no record's, verb's or sign-in's, so the signature passes for
nothing else.

## §4 Records

Public statements of who holds an address's identity key. The normative text
is `KEY-HOLDER.md` in oc-attest-protocol, a companion to its SPEC.md; this
section is the implementation's summary of it.

**One word for one thing.** The *key holder* is whoever holds the identity
key: `orangecheck` or `user`. These records never say "custody", the word
oc-attest-protocol's FEDERATION-CUSTODY.md uses for who holds funds.

Each record is text, LF-separated, one final LF, no CR, ASCII, fields in
exactly this order, nothing padded. Its id is the lowercase hex SHA-256 of
that text. The signatures travel beside the text, never inside it, so the id
is the one an envelope with its signatures emptied would have (family rule 4).

```
oc-attest-key:binding:v1        oc-attest-key:takeover:v1       oc-attest-key:retire:v1
did_oc: did:oc:<32 hex>         did_oc: …                       did_oc: …
address: bc1q…                  address: bc1q…                  address: bc1q…
nostr: <64 hex, x-only>         nostr: …                        binding: <binding id>
key_holder: orangecheck | user  binding: <binding id>           issuer: bc1q…
issuer: bc1q…                   key_holder: user                since_height: <n>
since_height: <n>               issuer: bc1q…                   since_block: <64 hex>
since_block: <64 hex>           since_height: <n>               reason: own_wallet | merged
trust: <CUSTODIAL_TRUST>        since_block: <64 hex>                   | deleted | withdrawn
  (key_holder orangecheck only) trust: <TAKEOVER_TRUST>

oc-attest-key:issuer:v1
old: bc1q…
new: bc1q…
since_height: <n>
since_block: <64 hex>
```

The two trust lines are fixed text (`CUSTODIAL_TRUST`, `TAKEOVER_TRUST` in
`src/records.ts`), the trust each record rests on, named in the record
(family rule 8).

- **binding**: an address and Nostr key belong to a did:oc, and who made the
  key: `orangecheck` (an account that starts without a passkey) or `user` (a
  passkey first). Before a takeover, a custodial address is a reserved
  identity: the key exists, and has signed its binding and nothing else.
- **takeover**: the user holds the key now; orangecheck held it until this
  record's anchor. The binding stays, so the address keeps its history and is
  never read as the user's from the start. It is the first thing the key
  signs after its binding.
- **retire**: ends a custodial binding that was never taken over.
  `own_wallet`: the account's own wallet address became its identity, and
  the key orangecheck made is shredded. (Not a wallet link, §6.)
- **issuer**: hands the issuer role from one address to another, signed by
  both.
- **since** is a block the record was made after (its height and hash, RPC
  byte order). A lower bound nobody can backdate. Whoever makes a record
  should name the block `SINCE_DEPTH` (6) below the tip, not the tip: a
  reorg can remove a block near the tip, and a record whose since block is
  gone is refused for good (`since_not_on_chain`). A binding cannot be made
  again, since its key is sealed once it has signed; a stranded takeover
  refuses the address beside any later one, and a stranded issuer record
  refuses every issuer read. An issuer record names its since at the same
  depth as the records after it: a record the new issuer makes with a since
  below its hand-over's is `issuer_not_yet`, and refused for good once
  published. Verifiers do not check the depth.
- **issuer** is orangecheck's issuer address, a mainnet P2WPKH address the
  spec names. The vectors use a placeholder burn key.

**Who signs.** The issuer signs every address record (`issuer_sig`, BIP-322
simple, base64). Every binding and every takeover also carries `address_sig`
(BIP-322 simple, by the identity address) and `nostr_sig` (BIP-340, 128 hex,
by the Nostr key over the 32-byte id). A retire carries the issuer's
signature only. An issuer record carries `old_sig` and `new_sig`, by each
address. Any envelope may carry `ots`, an OpenTimestamps proof of its
anchor digest (below). Wallet links (§6) carry no issuer signature.

**Proof of possession.** A binding without the address's own signatures is
refused, so an issuer can bind only an address whose key it holds, and the
issuer alone can neither reserve nor refuse anyone else's. A custodial key
signs one thing before a takeover: its own binding, once, at mint, before
the key is sealed (`possessionSign`). The binding's own header keeps that
signature from passing for any other record, a wallet link, or any verb's
message (`kr15`, `kw06`), and §5 refuses every signature by the address while
orangecheck holds it. In the browser, `identitySign` signs a user binding or
a takeover, never a custodial binding.

```json
{ "record": "<text>", "issuer_sig": "…", "address_sig": "…", "nostr_sig": "…", "ots": "…" }
```

**Anchors order everything.** Who held a key when is read from Bitcoin
anchors, never from a date anyone signed. A record copy is stamped with
OpenTimestamps over its **anchor digest** (`anchorDigest`), which covers its
signatures: SHA-256 over the tag `oc-attest-key:anchor:v1`, the 32-byte
record id, and the copy's signatures in its kind's fixed order, each of
them, tag and id included, as a 4-byte big-endian length and its bytes:

| record | signatures, in order |
|---|---|
| binding, takeover, retire | `issuer_sig`, `address_sig`, `nostr_sig` |
| issuer | `old_sig`, `new_sig` |
| wallet link, wallet unlink | `address_sig`, `wallet_sig` |

A signature the copy lacks is length 0; a BIP-322 one is the bytes its base64
decodes to, a BIP-340 one the 64 bytes of its hex. The digest is built from the
parsed fields, so any serialization of one copy has one digest (`kt01`,
`kv05`). A text that is not canonical, or a signature that is empty or in any
spelling but padded base64 or lowercase hex, has none, even where BIP-322
reads the signature, so no proof covers that copy (`kt02`). An empty
signature therefore never shares a digest with the copy that lacks it. The
id alone is never stamped: anyone holding a text can stamp it before anyone
signs it, so a proof of the id shows only that the text existed. A record
stamped over its id before anchor digests has no anchor until its copies are
stamped again over their anchor digests (`kv04`).

The caller MUST check the proof of every copy that carries one against its
own header chain, and gives each copy's `anchor` as what that proof attests,
`{ digest, height }`, or `null` where the copy has no proof that verifies.
A proof counts only for the copy whose anchor digest it stamps; one of the
id, or of another copy's signatures, is no proof from this copy and never a
refusal, and the other copies keep theirs (`kv01`, `kv02`, `kv03`). Every
rule below that orders records by their anchors counts only these, so a
text stamped early and signed late reads as unanchored (`kp01` to `kp07`).
There is no default: a copy with neither refuses the read
(`anchor_unchecked`), never plain Bitcoin (`kh14`, `kr14`, `kw05`, `ki08`,
`kb07`). A caller that cannot check proofs cannot call these functions, and
one that passes `null` without checking reads every address bound in an
issuer term that has ended as unread for good, never as held (below). An
anchor at or below a since block on the chain cannot be (`bad_anchor`), since
the record names that block's hash. Copies of one record
may carry different signatures and different proofs: a key can sign one text
twice, BIP-340 is not deterministic, and a legacy BIP-137 signature has other
forms that verify, which anyone can make from one already published. Each
copy is verified on its own before copies are grouped by id, since the same
signature can verify in one copy and fail in another, and each has its own
digest; a form made from a published signature is never stamped before it.
The earliest anchor of a copy that verifies, by a proof of that copy's own
digest, is the record's, in any order (`kh15`, `ki01`, `kb11`, `kb15`,
`kv02`).

**Issuer terms.** The verifier starts from the first issuer, the address the
spec names, and follows hand-overs signed by both sides forward only: out of
each issuer it reaches, never into one (`resolveIssuers`). So nothing gives an
issuer one before it, and two keys cannot move a term's start (`ki02`,
`ki04`). Anything else under the issuer tag is ignored, whatever is wrong with
it, since anyone with two keys can sign one (`ki07`). A hand-over is a record
by the old issuer, held to its term like any other: one naming a block below
the term's start is noise, and of the rest the earliest anchored ends the
term; one anchored later, or not at all, was made outside the term and moves
no term either (`ki11`). The key named by each hand-over the walk sets
aside, below a term's start or after its end, anchored or not, is a suspect,
and so is the key each hand-over out of a suspect names; an issuer of a term
never is (`resolveIssuers` gives `suspects`, `ki11`, `ki12`, `kp01`). A
suspect holds no term, but a binding or takeover it signs with the address's
own key is never noise (below), so a hand-over made outside a term cannot
turn the addresses its key binds into plain Bitcoin. No anchor is needed to
name one: a verifier whose chain is behind, or whose proof check fails,
holds no proof of the honest hand-over, and a stamp revealed for another
one must not make that verifier read the honest key's addresses as plain
Bitcoin. Naming more suspects only adds unread: a suspect needs both keys'
signatures, and a term's issuer is never one. Two at that earliest anchor, a
hand-over back to an issuer reached, or a hand-over that ends a term with a since block not on the
verifier's chain refuse the whole set (`ki05`, `ki06`, `ki11`). So does a copy
of any hand-over the walk counts anchored at or below a since block
on the chain, since no proof that verifies can put it there (`ki08`); off the
chain a since block can name any height (`ki06`). A hand-over out
of the last issuer with no anchor yet resolves nothing
(`handover_unanchored`): until it has one, no one can say where the term ends
(`ki10`). Anyone can anchor a published hand-over, since OpenTimestamps takes
any digest from anyone, so that unread ends within hours, and its signer
cannot hold it open. The read of the issuer tag
must be complete, as an address read must (below), else `unavailable`: a
hand-over it missed would leave every binding of the issuer handed to
unknown, and those addresses would read as plain Bitcoin (`ki09`). Without
issuer terms, from a short read or a refused set, only a binding or takeover
the address's own key signed could count, and that signature can be checked
without terms. A read holding one, or an address whose account names a
binding, is `unavailable`; a complete read without one is plain Bitcoin,
since no binding could count there (`kh20`). An issuer read cut short
therefore leaves every bound address unread until a complete one. An
issuer's term starts at the since block of the hand-over into it (0 for the
first), and a term that ended counts only for records anchored at or below
the anchor of the hand-over that ended it. A record outside its issuer's term
counts for nothing, whoever signed it, so a key that leaks only after its
term has ended can neither bind nor refuse an address. A custodial binding
or takeover it signs with the address's own key holds that address unread,
never plain Bitcoin and never refused, whatever later check it fails; only
a bad anchor, which no key makes, refuses there (below). That makes the
hand-over carry safety: orangecheck publishes one only once every record the
old issuer made has a published copy anchored at or below the hand-over's
since block, and only with its own proof complete (KEY-HOLDER §5). A binding it
missed would hold its address unread from the binding's anchor on,
whatever later check it fails, never as plain Bitcoin.

An issuer key leaked at any point in its term can sign a hand-over to a key
of its own then, have it stamped, and publish it at any later time. Its
anchor is the earliest, so the term ends there and the key it names is an
issuer from its since block on, while the honest hand-over's key, and each
issuer after it, become suspects. Every custodial binding or takeover the old
issuer made after the stamp, and every one by a suspect, is then held
aside, whatever later check it fails: those addresses read as unread, never
as plain Bitcoin, and a signature anchored below each record still reads
as without it. The stamp covers the hand-over's signatures, so it needs the
key at that time: a key held at a time acts as of that time. The same key
can hold every bound address unread with two hand-overs anchored in one
block, one back to an issuer reached, or one anchored first whose since
block is not on the chain
(`issuer_record_unverified`). None of these is ever plain Bitcoin, and each
ends only when a spec names a new first issuer.

**What a verifier checks** for one record, offline, stopping at the first
failure (`verifyRecord`):
1. an object with only those keys, string values (`malformed`);
2. the text parses and is canonical (`not_canonical`);
3. the issuer is in a term it holds (`issuer_unknown`, or `issuer_suspect`
   for a suspect) and `issuer_sig` verifies (`issuer_sig_invalid`);
4. the anchor, if given, is a height (`bad_anchor`);
5. the since block is inside the issuer's term, and the anchor no later than
   its end (`issuer_not_yet`, `issuer_retired`). Placement comes before the
   anchor's order, so a record outside its term is placed as outside it,
   whatever else is wrong with it (`kr16`);
6. the anchor is above the since block, where that block is on the chain
   (`bad_anchor`). Off the chain a since block can name any height, and step
   8 refuses it;
7. a binding or a takeover: `address_sig` is present and verifies, and
   `nostr_sig` is present and verifies (`address_sig_missing`,
   `address_sig_invalid`, `nostr_sig_missing`, `nostr_sig_invalid`). A retire
   that carries either is refused (`custodial_key_signed`);
8. its own header chain has `since_block` at `since_height`
   (`since_unverified`, `since_not_on_chain`).

The result says which signatures verify (`signed: { issuer, address }`),
whatever else failed, so a reader can tell a broken copy of a real record
from noise anyone can publish.

**Who holds an address's key** (`resolveKeyHolder`) comes from every copy the
verifier read for the address, under the issuer terms and the suspects of one
complete read of the issuer tag. A context without `suspects` refuses
(`suspects_unchecked`), since a binding by one would read as noise:
- a read short of the floor gives only the user's key, from the records in
  hand, marked `read: 'partial'` (`kh21`). A record it missed could only be
  a conflict the issuer made, such as a second binding, and that would
  refuse the person's own address. Anything else from it is `unavailable`,
  a conflict among the records in hand included (`kh06`, `kh21`). A read is complete when at least the read floor of the
  relays asked answered in full, each paged to its end, and none was cut off.
  The floor is the number asked, less the write quorum of 3, plus one, and
  never fewer than one: three of five (KEY-HOLDER §7). Key records carry a
  write quorum of their own (KEY-HOLDER §9), so this floor is not OC Pledge
  SPEC §11 item 15's. A record counts as published once three of the relays
  verifiers ask, each asked alone, serve it back, or every one of them does
  when verifiers ask fewer than three. The floor and the quorum together
  exceed the relays asked, so a complete read reaches at least one relay
  that holds each published record. ochk.io publishes every record to at
  least three of the relays verifiers ask;
- a binding or takeover counts only where a trusted issuer and the address's
  own key both signed it, and a retire where the issuer did. Anything else is
  ignored: anyone can publish under the address's tag, and the issuer alone
  cannot bind an address (`kh16`). A record outside its issuer's term (step
  5), or by a suspect, counts for nothing either, with one exception below.
  It never refuses: the owner of a plain address holding an old issuer key,
  or the current one with a since block below its term, could otherwise
  refuse the address for good (`kh14`, `kh18`, `kh22`). This is why anchors
  are a MUST (above);
- the exception: a custodial binding or a takeover outside every term, or by
  a suspect, that its issuer and the address's own key signed is held aside.
  It may be the only record of a key orangecheck holds, so it never reads as
  noise, and it holds unread every signature it reaches (§5), whatever later
  check its copies fail: its since block unchecked or off the chain, or its
  Nostr signature failing (`kh23`, `kh26`). Its reach is the same either
  way, so a binding reaches from its anchor what a copy of it in term failing
  the same check would refuse. Only a bad anchor on it refuses, every
  signature, as on any record. A user binding outside a term stays noise,
  since only a custodial one could hold the key. With no binding that
  counts, the address is `unplaced`; beside one, the state carries
  `unplaced`. Of several, it is the one that reaches the most: one no proof
  covers yet, else the earliest anchored. A copy of a record that counts,
  anchored after its term, is a later proof of that record and nothing more
  (`kh23`);
- a takeover held aside counts only beside a custodial binding with no
  takeover that counts, and only if it names that binding, matches its did:oc
  and Nostr key and is not below its since block; of several, the lowest
  since block is the state's `unplacedTakeover`. A retire anchored at or
  below that block stands, and the takeover is dropped; any other retire gives
  way to it, as to a takeover (`kh24`);
- a record that counts is held once any copy of it verifies. If none does,
  the address is refused (`record_unverified`, or `bad_anchor`), never read
  as unbound;
- a refusal by the records names the record it comes from (`cause`: its id,
  its anchor, and the state `without` it), so a signature anchored below that
  record reads as if it were not there (§5). Of records that refuse
  together, it is the latest: the highest anchor, and one no proof covers
  above all (`kh25`). `bad_anchor` names none: no key can make one, since no
  proof that verifies puts a record there, so it shows the caller's own proof
  check failed, and it refuses every signature. Nor do `named_binding_missing`
  and the refusals of the read itself (`unavailable`, `anchor_unchecked`,
  `suspects_unchecked`);
- no binding: plain Bitcoin (`unbound`). A binding the account itself names
  (its did:oc's record) exists whether found or not: `named_binding_missing`;
- exactly one binding and at most one takeover, which names the binding,
  matches its did:oc and Nostr key, and is not below its since block. Only a
  custodial binding is taken over;
- a retire counts only against the custodial binding it names. One naming
  another binding, or a user's, has no effect, so the issuer alone cannot
  refuse an address it never held (`kh17`). With no takeover: at most one,
  matching the binding's did:oc and not below its since block. After a
  takeover, a retire anchored at or below the takeover's since block refuses
  the address (`takeover_after_retire`), and any other has no effect,
  whatever it says. The issuer can make such a retire ahead of time and
  publish it after the takeover: that refuses the address, and moves nothing
  (KEY-HOLDER §10). Any issuer in its term may
  sign a retire; its issuer is never matched to the binding's;
- the result keeps `born` (who made the key, forever) beside `holder` (now:
  `orangecheck`, `user` or `retired`). Holding no takeover is not proof
  there is none, so `holder: orangecheck` means "as far as these records
  show", which only ever refuses more.

**Publication.** Kind 30078, no new kind. Each record has its own d tag,
`oc-attest-key:<address>:<id>`, so no record replaces another even under one
publishing key, plus a `t` tag `oc-attest-key:<address>` to read them by, and
a `t` tag `oc-attest-key`. No `t` tag is a bare address, so oc-attest SPEC
§6.2's address query returns attestations and never these records (`kn02`).
Wallet links and unlinks (§6) have a d tag that names the wallet, and carry
`t` tags `oc-attest-key:<wallet>`, `oc-attest-key:<identity>` and
`oc-attest-key`. An issuer record names no one address: it has only d tag
`oc-attest-key:issuer:<id>` and `t` tag `oc-attest-key-issuer` (`kn01`).
`publicationTags` builds the tags. Every record goes out under a fresh Nostr
key made for it and dropped once it has signed the event, as oc-chat §8.6's
host records do; none goes out under orangecheck's service key or the
person's own. A record's trust rests on its `issuer_sig` and `address_sig`,
never on who published it, and a publishing key kept and then leaked could
replace a record on any relay that keeps only the newest event per pubkey,
kind and d tag. Under a dropped key a record can never be replaced or
withdrawn either, so its maker publishes nothing that fails `verifyRecord`:
every issue call verifies the finished envelope and throws if it fails. A
hand-over (`issuerRecord`, `rotationSign`) and a wallet link or unlink
(`walletLinkRecord`, `walletUnlinkRecord` and their signers) have no issue
call; their makers check the same way before publishing: the hand-over with
`resolveIssuers` over a complete read of the issuer tag plus the new record
with its proof complete, which must give the new term, and a wallet record with `verifyWalletRecord`.

## §5 Signatures by a bound address

For a signature that already verifies for the address, given the key holder
above and what the verifier knows of when the signed artifact was made, each
height already checked against its own header chain (`judgeSignature`):
- `anchoredAt`: the signature's anchor, an OpenTimestamps proof or a
  transaction over a digest that commits to the signature's own bytes; it
  existed by this block. An anchor of the signed text, or of an id that
  leaves the signature out (an OC Stamp id), shows only that the text
  existed, and is no evidence here.
- `madeAfter`: a block whose hash the artifact commits to; it was made after.
- `live`: the verifier issued what was signed (a sign-in challenge) after it
  resolved the records.

| key holder | evidence | verdict |
|---|---|---|
| `unavailable` | any | refuse `unread`: never final, never plain Bitcoin |
| refused, naming a record | `anchoredAt` given, with impossible evidence (below) | refuse `bad_evidence` |
| refused, naming a record | `anchoredAt <` that record's anchor | as `without` it |
| refused, naming a record no proof covers yet | `anchoredAt` given | as `without` it, an acceptance as `unread` |
| refused otherwise | any | refuse `unresolved` |
| no record | any | accept `unbound`: plain Bitcoin |
| `unplaced` or bound | impossible evidence (not a height; `madeAfter ≥ anchoredAt`) | refuse `bad_evidence` |
| `unplaced` | `anchoredAt <` the binding held aside's anchor | accept `before_binding`: plain Bitcoin |
| `unplaced` | anything else | refuse `unread` |
| held, retired or taken over | `anchoredAt <` the custodial binding's own anchor | accept `before_binding`: plain Bitcoin |
| retired | any | refuse `retired` |
| orangecheck | any, a live sign-in included | refuse `orangecheck_held` |
| user from the start | any | accept `user_born` |
| taken over | `anchoredAt ≤` the takeover's since height | refuse `before_takeover` |
| taken over | `live`, or `madeAfter ≥` the takeover's anchor | accept `after_takeover` |
| taken over | anything else | accept `ambiguous_window` |
| bound, with `unplacedTakeover` | after `before_binding`: `anchoredAt` above its since height, or none | refuse `unread` |
| bound, with `unplaced` | an acceptance above, unless `anchoredAt <` the binding held aside's anchor | refuse `unread` |
| any, from a partial read | a refusal above but `bad_evidence` | refuse `unread`; an acceptance carries `read: 'partial'` |

`unread` says the records were not read in full; a verb treats it as not yet
checked, and never as a refusal. A read is cut short by relays that are down
or flooded under the address's tag, which anyone can cause, so a refusal on
it would hand every address's refusal to anyone with a relay connection.
`unresolved` comes only from records that conflict or that no copy of
verifies, which need an issuer's signature (`ks07`, `ks08`). A partial read
can accept the user's key and nothing else, and refuses impossible evidence
as any read does (`ks09`).

A record's effect on a signature depends on the two covering anchors, the
record's and the signature's. A signature anchored below the record's anchor
is read as if the record were not there: a refusal reaches only the
signatures not anchored below the record it comes from (`ks11`), and a
binding held aside only those at or above its anchor, whatever later check
it fails (`ks13`, `kh26`). A takeover held aside reaches those above its
since block (`ks14`). Otherwise the record
applies, with one cap: while no proof covers it, it can make an anchored
signature at most `unread`, never refused (`ks12`). So a binding held aside
with no proof yet makes every signature unread, and a conflict with no proof
yet cannot refuse the anchored past. Anyone can stamp a published signed
record, since OpenTimestamps takes any digest from anyone, so a record stays
without a proof for hours at most, and its signer cannot hold it there. What
reaches below a record's anchor is named: a takeover held aside, from its
since block, which only makes signatures unread; `bad_anchor`, which no key
can make; and `named_binding_missing`, which the account names.

ochk.io publishes and anchors a custodial binding before it shows the
address, so no signature by a key it holds exists before the binding's
anchor. A signature anchored below it is judged as from before any record
(`ks10`), whoever holds the key now. That narrows a late binding made inside
an issuer's term (its since block in the term, and an anchor no later than
the term's end), which needs that issuer's key and the address's own:
signatures anchored below it stay plain Bitcoin. A late binding by a leaked
old issuer key is outside its term: it is held aside, refuses nothing, and
holds unread the signatures at or above its own anchor (§4, `kh14`, `kh22`,
`ks13`). So is one by the current key whose since block is below its term.
When an issuer key is compromised, the hand-over still waits for the old
records' anchors, a matter of hours; in that window the owner and the leaked
key can make in-term late bindings, and this rule narrows them. A key leaked
inside its term can also sign a hand-over to a key of its own, stamp it and
reveal it later; that key is then an issuer until a spec names a new first
issuer (§4). The residual of the rule itself: what a key signed, with an
anchor of the signature itself below its binding's anchor, reads as plain
Bitcoin, whoever held the key then. A key held at that time acts as of that
time, and an anchor of the signed text alone gives nothing here.

A signature anchored above the takeover's since block but at or below the
takeover's own anchor is in an ambiguous window and is accepted, which adds
nothing beyond the named residual: orangecheck says it deleted its copy, and
that cannot be proven, so a copy it kept could sign after the takeover anyway.
The same holds for a signature with no anchor at all. Every verb applies this
rule to every signature by a bound address, except a revocation, which only
ends what its signer granted (KEY-HOLDER §8): Attest attestations and bonds,
Lock and Chat device binds and a Chat channel's control signature, Stamp
stamps, Agent delegations, actions, sub-delegation links and federation
guardians' signatures, Vote polls and ballots, Pledge pledges, outcomes and
abandonments, and ochk.io sign-in.

**One call for a verifier** (`keyHolderJudge`). A verifier passes the first
issuer, its own relay read and its own header chain, and gets `judge(address,
evidence)`, which reads and resolves the address and returns the verdict
above, and `judgeMany`, the same for a list of signatures. `judge` carries
`judgeMany` too, so a verb's core passed only `judge` judges every signature
of one verification (a tally's ballots, a delegation chain, a federation's
guardians) in one call. `read(tag)` returns
every copy relays served under one `t` tag (`oc-attest-key:<address>`, or
`ISSUER_TAG`) with each copy's proof checked (`Anchored`), and whether the
read reached the floor; a read that throws is short of the floor. A read may
call its third argument, `since(height)`, with the since height of a copy with
standing as soon as it sees one, before it ends: the judge then reads that
block at once, up to sixteen a call, and still once a call.
`blockHash(height)` may be async; one that throws gives no answer, which is
not a block the chain lacks, so a verdict resting on it is `unread`, and a
hand-over it would place ends no term, which leaves no terms. Each call,
`judge` or `judgeMany`, reads the issuer tag once, each address's tag once and
each block once, each tag on its own, so a flood under one address cannot cut
another's read.
Reads stay eight at a time across calls. A call keeps nothing once it ends,
so a later one sees a takeover published since. Issuer terms that do not
resolve leave none: an address with a record it signed is then `unread`, and
one with none is plain Bitcoin. An address that cannot have a record, any but
a mainnet P2WPKH one, is plain Bitcoin with no read, and bech32 in capitals is
read as its lowercase spelling. Of the issuer read, only hand-overs out of a
key the first issuer reaches are checked, each record once however many copies
carry it, so hand-overs between keys of anyone's own cost no signature check
and ask for no block. A `read` of your own checks a copy's proof only once a
signature gives it standing: `handoversReached(issuer, copies)` keeps those
under the issuer tag, and `addressSigned(address, issuers, copies)` those under
an address's tag, for the `issuers` the judge passes that read.

```ts
import { keyHolderJudge } from '@orangecheck/keys';

const { judge } = keyHolderJudge({ issuer, read, blockHash });
const verdict = await judge(address, { anchoredAt }); // { accept: true, reason } or { accept: false, reason }
```

**The read as well** (`@orangecheck/keys/read`). `relayJudge({ issuer,
headers })` is `keyHolderJudge` over relays and a header chain. `headers` is
a stamp-ots `BlockHeaderSource`: your node's, or an explorer you name and then
trust for the chain (`mempoolHeaderSource`). Each tag is read from `relays`,
nostr-core's `DEFAULT_RELAYS` by default, where ochk.io publishes, and the
read reaches the floor when `readFloor(asked)` of them, `asked -
WRITE_QUORUM + 1`, sent all they hold under it; a relay listed twice, in any
spelling, is asked once. Only events whose signature verifies and that are
under the tag count. A copy's proof is checked on `headers` only once a
signature gives the copy standing, and the read keeps no other copy: under the
issuer tag a hand-over the issuer reaches, under an address's tag a binding,
takeover or retire of that address signed by its own key or by an issuer the
walk reaches. A since block's hash is read from `headers` too, as soon as a
copy with standing names it while relays still answer (the read checks at
most 64 events early for this, and returns the same either way). A proof the
chain gives no answer for, or one past `TAG_HEADER_READS` new blocks under one
tag, leaves that tag's read short of the floor. So a copy no such key signed
costs no proof check. But a signature covers a record's text, not its proof:
anyone, with no key, can republish a signed record with a proof of their own.
One such event, its proof naming more than `TAG_HEADER_READS` blocks, leaves
an address with a record `unread`, never refused; under the issuer tag it
leaves every address with a record `unread`. Like the judge, the read keeps
nothing between calls, so a header or relay with no answer in one call is
asked again in the next. What a process keeps is sockets: with no `query` of
your own, its reads share one socket per relay, open while in use and for
`PROCESS_POOL_IDLE_MS` (ten seconds) after, so a script exits up to that much
later. Ten seconds is well under the 55 s a default relay waited after an
unanswered ping before it dropped the socket, so a process frozen between
calls (a serverless function) finds the socket still open. Each read still sends its own subscriptions and reads every record
again; a relay that refuses the handshake is dialled once more half a second
later, as nostr-core's page pool does, while the read's deadline leaves room
(and again each time it refuses after one of its sockets opened), and is never
skipped in a later call; a read that finds a socket's
subscriptions all taken gets a socket of its own. In a page that shares
nostr-core's pool, the read uses that pool instead. On Cloudflare Workers
(`navigator.userAgent` is `Cloudflare-Workers`, or `WebSocketPair` is defined)
there is no process pool: a socket belongs to the request that opened it, so
each judge call gets a pool of its own, closed when the call ends. The call's
reads share one socket per relay, each tag still its own subscription, so a
call over the five default relays opens five sockets, inside the six a Workers
request keeps open, and redials a relay that refuses the handshake as the
process's pool does. An isolate's first call also reads each relay's page size
(NIP-11), once for both its tags, kept for the isolate's life once read; a
relay whose read failed is read again next call. A call never waits on a read
another request started. A `KeyHolderSource` gives a call such a scope with its
optional `call`; with none, or one that throws, the call reads through `read`.
The root entry loads
neither nostr-core nor stamp-ots.

```ts
import { relayJudge } from '@orangecheck/keys/read';
import { mempoolHeaderSource } from '@orangecheck/stamp-ots';

const { judge, judgeMany } = relayJudge({ issuer, headers: mempoolHeaderSource() });
```

## §6 Wallet links

No money sits at the identity address, so its weight starts at zero. A
wallet link lets the coins at one of the user's wallet addresses count for
the identity, checked offline with no issuer: both addresses sign it.

```
oc-attest-key:wallet-link:v1          oc-attest-key:wallet-unlink:v1
did_oc: did:oc:<32 hex>               did_oc: …
address: bc1q…  (the identity)        address: bc1q…
wallet: bc1q…   (another address)     wallet: bc1q…
binding: <the identity's binding id>  link: <the wallet link's id>
since_height: <n>                     since_height: <n>
since_block: <64 hex>                 since_block: <64 hex>
ack: <WALLET_LINK_ACK>
```

```json
{ "record": "<text>", "address_sig": "…", "wallet_sig": "…", "ots": "…" }
```

- It is made in the browser, where both keys are: at takeover with W's first
  receive address (`walletKey`), or later with any address the user can sign
  for (`walletLinkSign`). Only a user who holds the identity key can make
  one; a did:oc alone links nothing.
- A link carries both signatures, BIP-322 simple. An unlink carries either
  (`walletUnlinkSign`): ending a link only ever refuses more, so either key
  may end it.
- Both addresses are mainnet P2WPKH in v1, and the wallet is never the
  identity address. The ack line is fixed text a wallet shows before it
  signs.
- `verifyWalletRecord` checks one copy: its shape, canonical text,
  signatures, anchor and since block, as in §4. Its result says whose
  signatures verify.
- A link is public: anyone can see which wallet backs which identity. A user
  who wants coins to back an account without publishing them uses
  oc-attest-protocol BOND.md's bond instead.

**Which identity a wallet backs** (`resolveWalletLink`), from every copy read
under the wallet's `t` tag:
- the read must be complete (the floor in §4), whatever it found: a missed
  link or unlink could only make another link count wrongly (`unavailable`);
- copies the record's own keys did not sign are ignored. A link both keys
  signed, or an unlink signed by the wallet or by that link's identity, of
  which no copy verifies refuses the wallet (`record_unverified`,
  `bad_anchor`). Copies of one unlink signed by different keys make one
  unlink signed by each (`kb13`);
- a link counts from its anchor. One not yet anchored does not count yet;
- one identity at a time, in anchor order. A link anchored while another is
  in force never counts, even after that one ends. Two anchored in one block
  with none in force never count;
- an unlink ends its link at the unlink's anchor. Asked about now, any unlink
  ends it, anchored or not;
- an unlink the wallet signed, of a link the read does not hold, refuses the
  wallet (`unlink_without_link`). One signed only by an identity is ignored:
  anyone can sign for their own address;
- `at` asks about the block at that height instead of now: only links and
  unlinks anchored at or below it count.

**Whether it counts for an identity** (`judgeWalletLink`), given the
identity's and the wallet's key holders (§4) and the wallet's link:

| case | verdict |
|---|---|
| the identity or the wallet refused, naming a record anchored above the link | as `without` that record |
| the same, naming a record no proof covers yet | as `without` it, an acceptance as `unread` |
| any of the three `unavailable`, none refused otherwise | refuse `unread` |
| any of the three refused for another reason | refuse `unresolved` |
| the wallet backs no identity | refuse `not_linked` |
| it backs another identity | refuse `linked_elsewhere` |
| the identity's complete read holds no binding, though the link names one | refuse `unresolved` |
| the identity is `unplaced` | refuse `unread` |
| another did:oc or binding than the identity's | refuse `link_mismatch` |
| a since block below the takeover's | refuse `before_takeover` |
| the identity's signature fails §5 at the later of the link's anchor and the binding's (the link names the binding, so it is never from before it), its since block as `madeAfter` | refuse with §5's reason |
| the wallet's signature is `unread` under §5 | refuse `unread` |
| the wallet's signature fails §5 otherwise (the wallet is itself a bound address) | refuse `wallet_key_refused` |
| otherwise | accept `linked`, with `read: 'partial'` where either signature's verdict carries it |

So a custodial account never links: the key orangecheck holds signs nothing.
A binding or takeover held aside reaches the link as it reaches any
signature, at the link's anchor (`kb17`).
A linked wallet's coins weigh for the identity as they weigh for the wallet
address, through an attestation by the wallet address re-resolved against
the chain; Stamp §8.1 step 7, Agent §4.4 and §8.4, and Pledge §8 say where.
The wallet can still sign as itself, so its coins weigh for both addresses:
a verifier that counts people rather than addresses treats a linked pair as
one.

## §7 The handover

At takeover, orangecheck's sealed copy of I goes to the key frame. ochk.io
passes the handover on and cannot open it.

What ochk.io can still do is ask for one. The opener seals I to the frame key
a signed job names, so an attacker who controls ochk.io's code and environment
can sign a job for a custodial account with a frame key of their own, and get
that account's I. That is no more than such an attacker can already do: they
hold the issuer and session keys and can sign in as any custodial account, and
a custodial key signs nothing a verifier accepts before its takeover (§5). The
opener's budget, its alert and its relay check limit this and make it visible;
they do not stop it. An I taken this way keeps signing after the account's own
takeover, which §5 accepts: the residual of a copy orangecheck kept. Once an
account has taken over, its row holds no seal, and getting I needs the
opener's private key and a backup still inside its window.

- **The custody seal.** ochk.io seals each custodial I with HPKE base mode
  (RFC 9180): DHKEM(X25519, HKDF-SHA256), HKDF-SHA256 and AES-256-GCM, `info`
  `oc-custody:v1`, to a public key whose private key orangecheck holds off
  ochk.io. The seal is `{ v: 1, kid, enc, ct }`. Its additional data is four
  fields, each with a 4-byte big-endian length in front:
  `oc-custody-seal:v1`, did_oc, address, kid.
- **The opener** holds that private key. For one takeover attempt it opens the
  seal, requires I to derive the bound address, and at once seals I again to
  the frame's key: the same suite, `info` `oc-keys:handover:v1`. The
  handover is `{ enc, ciphertext }`, and its additional data is these lines,
  with one final LF:

  ```
  oc-keys:handover:v1
  did_oc: did:oc:<32 hex>
  address: <the identity address>
  binding: <the custodial binding's record id>
  takeover_id: <uuid, lowercase>
  frame_key: <the frame's X25519 public key, unpadded base64url>
  ```
- **The frame** makes a fresh X25519 key pair for the attempt
  (`newFrameKey`), keeps the private key in memory, and opens the handover
  with it. The plaintext must be 32 bytes and derive the bound address; the
  frame then checks I's Nostr key against the binding before it locks
  anything. Once the handover is open, the frame ends the key
  (`forgetFrameKey`), which zeroes its bytes; a key ended this way opens
  nothing.

- **The re-seal.** A seal key lives for one epoch, 30 days. The opener makes
  the next one itself, off ochk.io, and reports its public half in a signed
  report. ochk.io pins that half, taken from the signed report, and seals new
  keys to it. The opener then opens each live row's seal with the old key and
  at once seals I again to the new one (`sealCustody`): the custody seal's
  suite, `info` and additional data, under the new kid. It seals only to the
  newest key it made, to the public half it holds and never to one ochk.io
  names, so a re-seal hands I to nobody. Once no live row is sealed to the old
  kid and every backup from before has rolled off, the opener destroys the old
  private key, and a seal kept from before opens with nothing. That limit
  holds only if a takeover's seal never crosses an epoch, so the opener
  re-seals no binding whose takeover it has seen on the relays or whose I it
  has handed over.

`openCustodySeal` takes the seal's private key as its 32 bytes, and
`openHandover` takes the frame's as its 32 bytes or as `newFrameKey` made it;
any other key object is `malformed`. A key `newFrameKey` made is known only to
the copy of this package that made it: a page that loads two copies, or both
the CommonJS and the ES module build, gets `malformed` from the other. Both answer `{ ok: true, identitySecret }`
or `{ ok: false, reason }`: `malformed`, `open_failed` (wrong key, or a changed
ciphertext or field), or `bundle_address_mismatch`. `sealHandover` refuses a
key that does not derive the fields' address, and `sealCustody` one that does
not derive the bound address. Neither takes an ephemeral key from its caller:
each seal draws a fresh one, since two seals to one key under one ephemeral
would share AES-GCM's key and nonce. Only the vector tests fix it, through
functions the package root does not export. The X25519 is
`@hpke/dhkem-x25519`'s, on noble's curve code, so neither end needs WebCrypto's
X25519; HKDF and AES-GCM use WebCrypto, which every browser with WebAuthn has.

The opener and ochk.io sign to each other with Ed25519 (RFC 8032) over the
UTF-8 of a text, the signature in unpadded base64url, and each holds the
other's public key pinned by its kid. ochk.io signs each job with its handover
key; the opener checks it before it opens anything:

```
oc-keys:job:v1
kid: <the handover key's kid>
handover_id: <uuid, lowercase>
takeover_id: <uuid, lowercase>
did_oc: did:oc:<32 hex>
address: <the identity address>
binding_id: <the custodial binding's record id>
binding_sha256: <hex SHA-256 of the stored binding envelope's UTF-8>
seal_kid: <the custody seal's kid>
enc: <the custody seal's enc>
ct: <the custody seal's ct>
frame_key: <the frame's X25519 public key, unpadded base64url>
not_after: <the job's last moment, ISO 8601 UTC>
```

A re-seal job is signed by the same key, over its own first line, so no
handover job's signature is a re-seal's:

```
oc-keys:reseal:v1
kid: <the handover key's kid>
reseal_id: <uuid, lowercase>
did_oc: did:oc:<32 hex>
address: <the identity address>
binding_id: <the custodial binding's record id>
binding_sha256: <hex SHA-256 of the stored binding envelope's UTF-8>
seal_kid: <the custody seal's kid>
enc: <the custody seal's enc>
ct: <the custody seal's ct>
to_kid: <the kid of the seal key to seal I to>
not_after: <the job's last moment, ISO 8601 UTC>
```

The opener signs each call it makes to ochk.io, the body by its exact bytes:

```
oc-key-opener:request:v1
<the opener key's kid>
<method>
<path>
<the time, Unix seconds>
<hex SHA-256 of the body>
```

Each text ends with one final LF. `jobText`, `resealJobText` and
`requestText` build them; the `ko` vectors pin all three, with signatures by
two burn keys.

## §8 Vectors

`test-vectors/keys-v1.json`: 150 vectors (derivation `kd`, lock and open `kl`,
v1 and v2, rotation `kz`, record `kr`, issuer `ki`, key holder `kh`, signature
`ks`, wallet record `kw`, wallet link `kb` and its copies `kc`, anchor digest
`kt`, pre-stamped records `kp` and covering proofs `kv`, publication `kn`, the
handover `kx`, the opener's texts `ko`, lock authorization `ka`, and signing
for a page `kg`), positive and
negative, each with `id`, `category`, `description`, `input` and `expected`
(or `cases`).

- Every secret and private key in it is a **disclosed burn key**, derived from
  a published label in `test/vectors.build.ts`. None guards anything. Never
  send funds to these addresses.
- `chain.headers` holds the four mainnet blocks the records name. `issuer`
  holds the placeholder issuer address and a complete read of the issuer tag,
  the issuer record every record and key-holder vector is checked under
  (`ki01` gives the terms).
- Each `kp` vector (`prestamp: true`) holds two cases that differ in one
  copy: a proof of its record id, then no proof. Both give one answer, for
  each rule that orders records by their anchors: the issuer walk, term
  placement, a retire against a takeover, the takeover's and the binding's
  anchors, and wallet-link precedence, links and unlinks.
- `yarn vectors` rebuilds the file. `yarn test` fails unless the committed
  file is byte-identical to a rebuild and every vector holds when read back
  from the JSON alone.
- Published vectors it is checked against: BIP-39 (32-byte entropy), NIP-06
  (both), BIP-84 (account, first receive and change addresses).

Two cross-checks outside the TypeScript:
- `python3 -I test/check_vectors.py test-vectors/keys-v1.json`, in Python's
  standard library and `cryptography`: the PRF input; both phrases as the
  BIP-39 encoding of I and W (against `test/bip39-english.txt`, pinned to the
  hash of the BIP's own list); both KEKs, every additional data, ciphertext
  and open, v1 and v2; each rotation's draws by depth, its bundle and copies,
  and ochk.io's commit rule over every `kz05` case; the record texts and ids, and which signatures each carries; each
  anchor digest and its input, and which copies have none; every copy's
  anchor read through its digest, so a proof of anything else is none; the
  issuer walk and its suspects, made again from the records for every `ki`
  vector but the one whose signature is bad; the order of each record check
  that needs no signature, placement before the anchor and the anchor before
  the chain; that every record copy gives its anchor, a proof
  or null, but those that show leaving it out, which refuse; the publication
  tags; that a read short of the floor resolves only the user's key, and that
  with no issuer terms only a binding or takeover carrying the address's
  signature blocks; the key-holder and signature rules, each refusal's record
  and the records held aside included, over every `kh` and `ks` case but the
  four whose records carry an issuer signature by another key, under the
  file's issuer terms and suspects; the wallet-link rule over every
  `wallet_link` vector; every lock
  authorization's text, which fields it refuses to carry, and the check's
  order, with each signature read as made by `signed_by` over `signed_text`;
  and the handover, with its own HPKE written from RFC 9180 and checked first
  against the CFRG vector in `test/hpke-cfrg-vector.json`: every `kx` key
  pair from its seed, every custody seal, re-seal and handover rebuilt byte
  for byte and opened, every refusal; and the opener's job, re-seal job and
  call texts, each signature made again and checked
  under its pin and not the other's. Its only curve math is X25519 and
  Ed25519, so it takes the records' signatures as given, and
  `wallet_link_copies` (copies with bad signatures) is for a checker that can
  verify BIP-322.
- `test/fedimint-xcheck/`: Fedimint's own HKDF crate and rust-bip39 print
  the root and client secrets `test/derive.test.ts` pins.
- `test/fedimint-restore/`: the vectors' 24 words for W, read by Fedimint's
  own `fedimint-bip39`, `fedimint-client` and `fedimint-client-module` at
  v0.13.0, and by `fedimint-sdk` 0.1.0, the code `@fedimint/web-sdk` 0.1.0
  runs in a browser. They give the same root and client secrets, come back
  whole from every stored form, and reopen the SDK's store; other words over
  that store are refused. `cargo test --release` needs rustc 1.91 or later
  (the lock's iroh crates ask for it), cmake (aws-lc-sys) and libclang
  (bindgen, for aws-lc-sys and RocksDB). Where libclang ships without its
  own headers, point bindgen at the compiler's, for example
  `BINDGEN_EXTRA_CLANG_ARGS=-I/usr/lib/gcc/x86_64-linux-gnu/13/include`.

## §9 The frame's calls

The key frame (keys.ochk.app) calls ochk.io over these routes. This package
builds each request and reads each answer (`src/frame.ts`), and ochk.io's
tests send the same requests and read their answers with the same readers, so
a field renamed on one side fails the other's tests.

- Every call but the two abandons carries the attempt's one-time ticket in
  `x-oc-takeover-ticket` (`TICKET_HEADER`) and no cookie. An abandon is a
  simple request: `text/plain`, the ticket in the body (`leaveBody`).
- A refusal is a non-2xx answer whose `reason` is a word of lower case,
  digits and underscores (`reasonWord`). Every reader takes what `JSON.parse`
  gave and never throws.

| call (`FRAME_ROUTES`) | request | answer, as read |
|---|---|---|
| POST `takeover.start` | `{}` | `readAttempt`: `takeover_id` (uuid), `did_oc`, `address`, `nostr` (64 hex), `binding` (the signed envelope, an object), `issuer`, `since` `{ height, block }`, `create` (an object) |
| POST `takeover.handover` | `handoverRequest`: `takeover_id`, `frame_key`, `registration` | `answeredState(v, 'awaiting_handover')` |
| GET `takeover.handover` (`attemptPath`) | none | `readHandoverPoll`: `handover` `{ enc, ciphertext }`, `state: 'awaiting_handover'`, or ended with `reason` |
| PUT `takeover.copy` | `copyRequest`: `takeover_id`, `copy`, and with a v2 copy `bundle` | `answeredState(v, 'copy_stored')` |
| GET `takeover.copy` (`attemptPath`) | none | `readStoredCopy`: `copy`, field by field the copy sent, and `bundle`, field by field the bundle sent with it (none with a v1 copy); `get.challenge`, base64url of 16 bytes or more (`FINISH_CHALLENGE_MIN`); `get.timeout` |
| POST `takeover.finish` | `finishRequest`: `takeover_id`, `assertion`, `request` `{ record, address_sig, nostr_sig }` | `readFinished`: `state: 'taken_over'`, `record_published` (a boolean) |
| POST `takeover.abandon` | `leaveBody({ takeover_id }, ticket)` | none |
| POST `lock.start` | `{}` | `readLockChange(v, expect, operation)`: `change_id` (uuid), `operation` (the one asked: `add_passkey`, the default, `phrase_copy` or `wallet_rotate`), `did_oc`, `address`, `nonce` (64 hex), `copies` `[{ credential_id, transports?, copy }]`, `bundle` (the account's bundle, or null), `phrase` (the phrase copy, or null), `depth` (wallet_rotate only, and always there), `create?` (add_passkey or a restore only) |
| POST `lock.finish`, add_passkey | `lockFinishRequest`: `change_id`, `registration`, `copy` (v2 once the account has a bundle), `address_sig` | `readLockFinished`: `state: 'committed'`, `credential_id` (the passkey sent), `another_device` (a boolean) |
| POST `lock.finish`, phrase_copy | `phraseFinishRequest`: `change_id`, `copy` (the phrase copy), `address_sig` | `answeredState(v, 'committed')` |
| POST `lock.finish`, wallet_rotate | `rotateFinishRequest`: `change_id`, `bundle`, `copies` `[{ credential_id, copy }]`, `registration` (a restore's new passkey only), `address_sig` | `answeredState(v, 'committed')` |
| POST `lock.abandon` | `leaveBody({ change_id }, ticket)` | none |
| POST `signin.options`, no ticket | `signInOptionsRequest`: `code_challenge` (ochk.app's PKCE S256 challenge) | `readSignInOptions`: `ticket`, `get.rpId`, `get.challenge` (base64url of 16 bytes or more), `get.timeout` |
| POST `signin.verify`, the options' ticket | `signInVerifyRequest`: `assertion` | `readSignInCode`: `code`, 43 characters of base64url |

`readAttempt` and `readLockChange` answer `wrong_account` for a well-formed
answer about another account than the one the frame expects, and
`attempt_invalid` for anything else they refuse. `readAttempt` checks the
binding offline: in canonical form, a custodial binding of this did_oc,
address and Nostr key, its since block at or below the attempt's, and
signed by the attempt's issuer and by the address. The issuer's terms and the
header chain are ochk.io's to check, at finish (§7). `readLockChange` takes
only passkey copies of this account and address, each under its own
credential id, and a phrase copy only of this account and address, under no
credential, and a bundle only of this account and address. Every copy is v1
when the bundle is null and v2 of the bundle's kid when it is not; anything
else is `attempt_invalid`. `readSignStart` reads `bundle` the same way. A restore
with the 24 words opens the phrase copy instead of a passkey's: before v2 as an
`add_passkey` change, and from v2 as `wallet_rotate` at the `restore` depth, on
any account. Sign-in opens no key: the frame checks
that `rpId` is its own host, and hands the code to ochk.app, whose server
redeems it with the PKCE verifier. `readStoredCopy` answers `copy_invalid` for a copy that differs
from the one sent in any field, and `attempt_invalid` for a challenge it
cannot use.

## §10 The rule a host runs

A host turns the key-holder rule (§5) on in steps, and times its judge
before it refuses anything. `@orangecheck/keys/rule` holds that step for
every verifier, so each reads its flag the same way. It imports nothing and
reads no environment: the caller passes its own flag value.

- `keyHolderRule(value, unknown?)` reads the flag: `report` and `enforce` as
  written, trimmed, and anything else `off`. `unknown` hears a value that is
  set but none of the three, so a typo can be logged. What `unknown` throws
  reaches the caller; what `log` throws is ignored, since it runs inside a
  verification.
- `ruledJudge(rule, judge, { budgetMs, surface, log })` gives the judge a
  verifier takes as its `keyHolder`:
  - `off`: none, so the verifier asks no judge.
  - `enforce`: the judge's verdict. A judge that is missing, throws, answers
    no verdict, or takes longer than `budgetMs` gives `unread`, which is
    never a pass.
  - `report`: an acceptance as the judge gave it, and
    `{ accept: true, reason: 'not_enforced' }` for anything else, so nothing
    is refused.
  - Under both, `log` gets one line per call: `surface`, `rule`,
    `key_holder` (`accepted`, `refused` or `unread`; for many signatures the
    worst), `signatures`, `judge_ms`, `budget_ms`, `timed_out` and
    `refusals`. `refusals` names each refused signature's reason once, in the
    order of `KEY_HOLDER_REFUSALS` (`bad_evidence`, `before_takeover`,
    `orangecheck_held`, `retired`, `unresolved`), with any other reason an
    inner judge gives as `other` last; it is empty when nothing was refused.
    `unresolved` is the one reason not about who holds the key: the
    address's records conflict, or no copy of one verifies (§5). A line never
    holds an address or any text an inner judge made.
  - It carries `judgeMany` only where the judge does. A wrong count, a
    throw or a slow call leaves every signature unread.
  - A rule that is none of the three, a budget that is not a positive
    number of milliseconds at most 2147483647 (setTimeout's longest delay),
    an empty surface, or a judge or log that is not a function is a
    TypeError.

`@orangecheck/keys/host` gives a reader site the whole step from what it
set: `hostKeyHolder({ rule, issuer, relays, surface, budgetMs, log, unknown,
headers })` answers the `keyHolder` its verifiers take, so no site builds the
judge itself.

- `rule` is the flag as set, read with `keyHolderRule`. Under off it answers
  none and reads nothing.
- `issuer` is the first issuer (§5), a mainnet P2WPKH address, trimmed.
  `relays` is a list or one string split at commas and spaces, each asked
  once: nostr-core's DEFAULT_RELAYS when unset or empty. Relays are counted
  as the judge asks them, so two spellings of one relay (case, a trailing
  slash, `:443`) count once. An issuer of any other kind, fewer than
  WRITE_QUORUM (three) relays, or one that is not a wss URL leaves the judge
  missing, which is unread under enforce, never a pass.
- `headers` is blockstream.info's (`https://blockstream.info/api`, the same
  requests as mempool.space's), with a 4 s read (`HEADER_READ_MS`), unless the
  site gives its own. From a server function it answers in about 0.3 s, where
  mempool.space took about 2.9 s a request, so one header, two requests, did
  not fit a judgment's 5 s.
- `unknown` hears `rule` with the value cut to 32 characters, or `issuer` or
  `relays` with none, so nothing it hears holds an address. What it throws
  reaches the caller.
- It reads no environment. This entry carries the relay and OpenTimestamps
  code, so a page that may run with the rule off asks `keyHolderRule` first
  and imports this only when the rule is on.

## §11 Signing for a page

After a takeover, a page can ask the key window to sign one of five texts
with the identity address. The window opens the key with a lock passkey and
hands the signature back to the page. Nothing else crosses: the page gives a
ticket and the text it or ochk.io built, and the window gives back a
signature over a text from a closed set.

| purpose | who may ask | the text |
|---|---|---|
| `reproof` | ochk.app (the row's `parent`) | OC Attest SPEC A.1 `orangecheck-auth`: the account's address, `audience` its did:oc, `purpose: sudo`, no other extension, at most ten minutes long, not expired, issued no more than two minutes ahead |
| `device_bind` | a `signers` origin (chat.ochk.io, vault.ochk.io) | OC Lock §3.2 v3 (`oc-lock:device-bind:v3`): the account's address, `device_pk` and `nostr_pk` as 64 lowercase hex, `device_id` as 32, `created_at` within ten minutes of the window's clock |
| `device_revoke` | a `signers` origin | OC Lock §3.5 v2 (`oc-lock:device-revoke:v2`): the account's address, `device_id` as 32 lowercase hex, `revoked_at` within ten minutes |
| `wallet_link` | ochk.app | KEY-HOLDER §2.6 (`oc-attest-key:wallet-link:v1`) naming the account's did:oc and address, as `walletLinkRecord` writes it, and exactly the record whose id sign start named |
| `wallet_unlink` | ochk.app | KEY-HOLDER §2.7 (`oc-attest-key:wallet-unlink:v1`), on the same terms, as `walletUnlinkRecord` writes it |

Each text ends in one LF and has no other line. ochk.io builds a wallet
record, not the page, and a wallet record carries no time for the window to
check, so the window signs only the record whose id ochk.io's sign start
answered: a page that sends another record for the same account is refused.
The window reads start's answer, then runs `signable` with that id before it
shows the prompt, and signs with the same context, so a refused text never
reaches the passkey.

- **`signable(purpose, text, { didOc, address, now, textSha256 })`** checks a
  text against that set; `now` is Unix milliseconds, and `textSha256` is the
  record id sign start named, which a wallet purpose needs. It answers
  `purpose_refused` for another purpose and `text_refused` for any other
  text. A wallet purpose's context without a record id in lowercase hex is a
  TypeError.
- **`signFor(purpose, text, key, ctx)`** also refuses a key of another
  address (`wrong_account`). Otherwise it returns `signMessage`'s signature
  over the text's bytes.
- **`@orangecheck/keys/page`** holds the page's side. It imports nothing.
  - `signRequest` builds the message; `readSignRequest` is the window's read
    of it.
  - `readSignAnswer` reads the window's steps (`ready`, `unlock`, `signing`)
    and its answer. A signature by another address reads as
    `wrong_account`.
  - `mayAsk(opener, purpose)` gives who may ask for what.
  - The reason words: the window's own (`SIGN_REFUSALS`) and ochk.io's,
    which it passes on (`SIGN_PASSED_REASONS`).
  - The handshake, for every operation, framed or in a window:
    `openKeysWindow` opens the key page top-level on the click (by one name,
    never `noopener`), and `watchClosed` says when it closed. `connectFrame`
    takes one `ready` from that window at its origin (`isFrameReady`, version
    `KEYS_PROTOCOL`), answers `connect` with a private port, sends the request,
    and routes the steps and one answer back (`readFrameMessage`); `stop` and
    `cancel` end it. ochk.app and wallet-adapter run this code, so neither
    keeps a copy of the handshake.
- **ochk.io's side** is in `FRAME_ROUTES.sign` (`ticket`, `start`).
  `readSignStart` reads start's answer: the account's lock copies, the
  unlock's challenge, `opener`, the origin the ticket was issued to, and
  `text_sha256`, the id of the wallet record ochk.io built for a wallet
  purpose (null for the others). It answers `wrong_opener` when the opener is
  not the window's, and `attempt_invalid` for a wallet purpose without a
  record id or another purpose with one.

Vectors `kg01` (accepted, with their signatures) and `kg02` (each refusal
alone) are in `keys-v1.json`. keys' tests rebuild every accepted text with
the builders the pages and ochk.io use, sdk `issueChallenge`, lock-device
`buildBindingStatement` and `buildRevocationStatement`, and
`walletLinkRecord` and `walletUnlinkRecord`, so a builder that drifts fails
here.

## Using it

```ts
import { randomSecret, deriveIdentity, lockWithPasskey, openWithPasskey } from '@orangecheck/keys';

const I = randomSecret();
const W = randomSecret();
const { address, npub } = deriveIdentity(I);
const copy = lockWithPasskey({ identitySecret: I, walletSecret: W, prfOutput, credentialId, didOc });
const opened = openWithPasskey(copy, prfOutput); // { ok: true, identitySecret, walletSecret }
```

One call per step of a key's life (`src/issue.ts`). Each returns the record's
id, its anchor digest, its envelope and an unsigned kind-30078 event; the
caller stamps the anchor digest, never the id, with OpenTimestamps, adds the
proof as `ots`, and signs the event with a
fresh Nostr key, which it then drops (§4). `since` below is the block
`SINCE_DEPTH` below the tip.

```ts
import {
    SINCE_DEPTH, countersignTakeover, identityKeys, issueCustodialBinding, issueRetire, randomSecret, readBack, signTakeover,
} from '@orangecheck/keys';

const since = { height: tipHeight - SINCE_DEPTH, block: blockHash(tipHeight - SINCE_DEPTH) };

// ochk.io mints a key it holds, and binds it. The key signs its own binding, then is sealed.
const keys = identityKeys(randomSecret());
const bound = issueCustodialBinding({ didOc, keys, issuer, since, ctx });

// After publishing a batch, and before counting it done:
readBack({ address: keys.address, expect: { binding: bound.id, holder: 'orangecheck' }, lookup, ctx });
// { ok: true } or { ok: false, reason: 'unavailable' | 'not_seen' | 'other_binding' | 'holder_differs' | 'refused' }

// Ending a binding never taken over (`withdrawn` undoes a published one):
issueRetire({ didOc, address: keys.address, binding: bound.id, reason: 'withdrawn', issuer, since, ctx });

// The takeover, in two phases. The key frame signs first; ochk.io checks it
// against the binding it holds, adds the issuer's signature, and deletes its
// copy of the key only after `ok: true`. A fresh Nostr key publishes it, as every record.
const request = signTakeover({ binding: bound.envelope, keys, issuer: issuer.address, since });
const done = countersignTakeover(request, { binding: bound.envelope, issuer, ctx });
```

Between the two phases, the opener hands I to the frame (§7):

```ts
import { newFrameKey, openCustodySeal, openHandover, sealHandover } from '@orangecheck/keys';

// In the frame: one key pair per attempt; its public half goes to ochk.io as frame_key.
const frame = await newFrameKey();
const fields = { didOc, address, binding: bindingId, takeoverId, frameKey: frame.publicKey };

// In the opener, from the job ochk.io signed:
const opened = await openCustodySeal(sealed, sealPrivateKey, { didOc, address });
const handover = opened.ok ? await sealHandover(opened.identitySecret, fields) : null;

// Back in the frame:
const got = await openHandover(handover, frame.privateKey, fields); // { ok: true, identitySecret } or { ok: false, reason }
```

`issuer` is `{ address, addressKey }`; an issue call refuses a key that is
not that address, fields that do not make a canonical record, and a finished
envelope that does not verify under `ctx`, such as one whose since block is
not on its chain or is outside the issuer's term. `ctx` is
`{ issuers, suspects, blockHash }`, where `issuers` and `suspects` are what
`resolveIssuers` gives for a complete read of the issuer tag (§4).
`issueCustodialBinding` binds the address and Nostr key of the `keys` it is
given, and refuses keys whose private halves are not theirs.
`countersignTakeover` never throws on what the frame sends: it answers
`{ ok: false, reason }`, from `malformed` to the finished envelope's own
`verifyRecord` failure. It checks the request, not ochk.io's state: call it
only for an account whose binding ochk.io still holds and has neither
retired nor handed over.

MIT.
