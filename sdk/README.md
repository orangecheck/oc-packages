# `@orangecheck/sdk`

> **Full reference:** [ochk.io/docs/sdk/sdk](https://ochk.io/docs/sdk/sdk) — auto-generated from the TypeScript source on every release.
> Hand-written prose below is the high-level overview; the docs site is the source of truth for every export, type, and signature.


**Proof of Bitcoin stake for the open web.**

A sybil-resistance primitive for forums, Nostr relays, airdrop gates, DAO votes, and any open platform that needs to filter bots without KYC. Bitcoin UTXOs are the only credible signal of commitment: honest users pay nothing, attackers pay real opportunity cost.

No custody. No account. No permission. The SDK is MIT; the protocol is open forever.

---

## Install

```bash
yarn add @orangecheck/sdk
```

---

## The 30-second integration

### 1. Gate any action with one call

```ts
import { check, unreadReason } from '@orangecheck/sdk';

// "Only let this user post if they have 100k sats unspent for 30 days."
const result = await check({
    addr: 'bc1q...',
    minSats: 100_000,
    minDays: 30,
});

if (result.ok) {
    // let them through
} else if (unreadReason(result.reasons)) {
    // nothing was concluded: say "couldn't check", not "rejected"
    console.log('unread:', unreadReason(result.reasons)); // e.g. 'chain_unread'
} else {
    console.log('rejected:', result.reasons); // e.g. ['below_min_sats']
}
```

`check()` finds the most recent attestation for the subject, verifies the Bitcoin signature, recomputes sats + days from live chain state, and compares against your thresholds. One call.

When it could not read what the answer rests on, `reasons` holds an `*_unread` reason and nothing is concluded: `chain_unread` (no chain API answered; ask again), `utxo_cap_unread` (the address holds more coins than the chain API lists, about 500; asking again does not help), `provider_refused_unread` (a chain API refused the lookup), `attestation_unread` or `stake_unread` (the relays did not finish a read). `ok` is `false` and no `below_min_*` comes with them, and `sats`, `days` and `score` are not a reading. Decode with `unreadReason()` before you map reasons to words, and never let an unread answer through a gate that fails open: anyone can push an address past the UTXO cap by sending it dust.

### 2. Or call the hosted API — no SDK needed at all

```bash
curl "https://attest.ochk.io/api/check?addr=bc1q...&min_sats=100000&min_days=30"
# { "ok": true, "sats": 125000, "days": 47, "score": 30.12, ... }
```

Same logic, zero dependencies. Useful from any language, any runtime, any shell script.

### 3. Verify a raw attestation (no Nostr round-trip)

```ts
import { verify } from '@orangecheck/sdk';

const outcome = await verify({
    addr: 'bc1q...',
    msg: canonicalMessage, // the exact signed text
    sig: signature,
});

if (outcome.ok) {
    console.log(outcome.metrics); // { sats_bonded, days_unspent, score }
}
```

The signature's bytes decide how it is checked: 65 bytes is a legacy (BIP-137) signature, on any address it can stand for, and anything else is BIP-322 simple, with or without the `smp` prefix. `outcome.codes` names the one that verified, `sig_ok_bip322` or `sig_ok_legacy`. A BIP-322 full or proof-of-funds signature gets `sig_unsupported_script`. The `scheme` input is ignored.

Use this when you already hold the `(addr, msg, sig)` tuple — e.g., a user pasted it into your UI, or you're verifying an offline proof.

---

## Express / Next middleware

Want drop-in route-gating? Use [`@orangecheck/gate`](https://www.npmjs.com/package/@orangecheck/gate) (wraps this SDK):

```ts
import { ocGate } from '@orangecheck/gate';

app.post('/post', ocGate({ minSats: 100_000, minDays: 30, address: { from: 'query' } }), handler);
```

`address` says where the gate reads the address to check: `{ from: 'query' }` reads `?ocAddr=...`; a header, a cookie, the body or your own function work too. With no source, every request gets 401 `no_subject`. Query, header, cookie and body are caller-supplied, so any client can name any funded address. For real auth, resolve the address from a signed session with your own function (see the gate README's [signed-challenge section](https://github.com/orangecheck/oc-packages/tree/main/gate#signed-challenge-auth)).

---

## Signed-challenge auth (proving address control)

For gates that can't trust the address source — e.g. when the client sends the address in a public header or query string — prove control first with a short-lived BIP-322 challenge. The proven address goes into a signed session cookie or JWT, and the gate reads from there.

```ts
// --- Server: issue a challenge ---
// --- Client: ask the user's wallet to sign c.message with BIP-322 ---

// --- Server: verify ---
import { issueChallenge, verifyChallenge } from '@orangecheck/sdk';

app.get('/auth/challenge', (req, res) => {
    const c = issueChallenge({
        address: req.query.addr,
        ttlSeconds: 300,
        audience: 'https://example.com', // optional origin binding
        purpose: 'login', // optional label
    });
    // Remember the nonce against the session so we can defeat replay on verify.
    req.session.ocNonce = c.nonce;
    res.json({ message: c.message, nonce: c.nonce, expiresAt: c.expiresAt });
});

app.post('/auth/verify', async (req, res) => {
    const { message, signature } = req.body;
    const r = await verifyChallenge({
        message,
        signature,
        expectedNonce: req.session.ocNonce,
        expectedAudience: 'https://example.com',
        expectedPurpose: 'login',
    });

    if (!r.ok) return res.status(401).json({ reason: r.reason });

    // r.address is cryptographically proven. Stash it on the session.
    req.session.verifiedAddress = r.address;
    res.json({ ok: true, address: r.address });
});
```

To apply OC Attest's key-holder rule (KEY-HOLDER.md §8), pass a judge as `keyHolder`, such as the one `@orangecheck/keys` makes. A signature whose key orangecheck holds is then `key_held`. When the address's records could not be read in full, the answer is `key_unread`. That is not a refusal: ask the person to try again. Pass `keyHolderLive: true` when you resolved the address's key holder before you issued the challenge. `verify()` takes the same `keyHolder` and answers `sig_key_held` or `sig_key_unread` in place of `sig_ok_*`.

The challenge message uses a distinct `orangecheck-auth` header and `ack` literal, so a signed auth challenge can never be confused with a reputation attestation. Pair with `@orangecheck/gate` like so:

```ts
app.post(
    '/post',
    ocGate({
        minSats: 100_000,
        address: { from: (req) => req.session.verifiedAddress },
    }),
    handler
);
```

Now the gate doesn't have to trust the client — the address it sees has been cryptographically proven earlier in the session.

---

## Bonds: one coin backing one account

An attestation publishes an address. A bond keeps it private. The holder signs
once to back one subject with one unspent coin, and whoever relies on the bond
sees only floors (at least N sats, at least D days) and a nullifier that is the
same for that coin at that site and unrelated anywhere else. The registry keys
the nullifier with its own secret, so nobody can find the coin by hashing
outpoints. Not to be confused with an attestation's `bond:` line (an amount at
a public address) or `@orangecheck/pledge-core`'s `verifyBond`. Spec:
[`BOND.md`](https://github.com/orangecheck/oc-attest-protocol/blob/main/BOND.md).

```ts
import { bondFloors, bondNullifier, esploraSource, issueBondMessage, verifyBond } from '@orangecheck/sdk';

// Registry: hand the holder a message naming their coin and your subject.
const { message } = issueBondMessage({ address, outpoint: `${txid}:${vout}`, subject: didOc });

// The holder signs it with BIP-322 in their wallet, then you verify the
// signature and the coin: unspent, confirmed, 6+ deep, at that address.
const r = await verifyBond({ message, signature, subject: didOc, source: esploraSource() });
if (r.ok) {
    const age = r.bond.tip.height - r.bond.confirmed_height + 1;
    // NULLIFIER_KEY: your registry's secret, 32+ bytes, kept for good.
    const nullifier = bondNullifier(NULLIFIER_KEY, audience, r.bond.outpoint);
    const claim = { ...bondFloors(r.bond.sats, age), nullifier };
}
```

`checkBondCoin` re-checks a stored bond's coin later; a spent coin ends the
bond. Ban a nullifier and you've banned the coin: the holder has to move it to
get past the ban, and moving it restarts its age.

---

## Creating an attestation (issuer side)

If you're building a wallet, a Nostr client, or a settings page where users should be able to _create_ a proof, use:

```ts
import { buildCanonicalMessage, createAttestation, publishAttestation } from '@orangecheck/sdk';

// 1. Build the canonical message
const message = buildCanonicalMessage(
    {
        address: 'bc1q...',
        identities: [
            { protocol: 'nostr', identifier: 'npub1alice...' },
            { protocol: 'github', identifier: 'alice' },
        ],
    },
    {
        bond: '1000000', // 1M sats
        expires: '2027-01-15T12:00:00Z', // optional
    }
);

// 2. Hand to the user's wallet (BIP-322)
const signature = await userWallet.signMessage(message);

// 3. Package into an attestation envelope
const envelope = await createAttestation({
    message,
    signature,
    scheme: 'bip322',
    address: 'bc1q...',
    identities: [
        { protocol: 'nostr', identifier: 'npub1alice...' },
        { protocol: 'github', identifier: 'alice' },
    ],
});

// 4. Optional: publish to Nostr for decentralized discovery
await publishAttestation({ envelope, npub: userNpub });

// envelope.attestation_id is the content-addressed SHA-256 of the message —
// share it as a URL, embed, or QR.
```

---

## What an attestation proves

| Claim                              | Strength            | How a verifier checks                  |
| ---------------------------------- | ------------------- | -------------------------------------- |
| You control address `bc1q…`        | Cryptographic       | BIP-322 signature verification         |
| The address holds `N` sats         | On-chain, trustless | Live query to mempool.space / Esplora  |
| The bonded UTXO is `N` days old    | On-chain, trustless | Confirmation time compared to now      |
| You claim to be `@alice` on GitHub | **Self-asserted**   | Out-of-band (gist, `.well-known` file) |

`verify()` covers the first three. The fourth is up to the relying party — use `verifyIdentity()` for structured out-of-band checks on Nostr, GitHub and a domain's `https://<domain>/.well-known/orangecheck.txt` (no DNS TXT lookup). A Twitter binding always comes back `verified: false`: check the tweet yourself.

---

## Identity verification (optional)

```ts
import { verifyIdentity } from '@orangecheck/sdk';

const result = await verifyIdentity(
    envelope.attestation_id,
    { protocol: 'github', identifier: 'alice' }
    // Optional: pass { relays } for 'nostr', { tweetUrl } for 'twitter'.
);

if (result.verified) {
    // the GitHub gist contains the attestation ID → handle ownership proven
}
```

Identity bindings are self-asserted inside the signed message. They are **claims**, not proofs. Always verify out-of-band before honoring them.

---

## Scoring

The reference algorithm is intentionally simple:

```
score_v0 = round( ln(1 + sats_bonded) * (1 + days_unspent / 30), 2 )
```

This is **advisory**. Relying parties should compare `sats_bonded` and `days_unspent` against their own thresholds rather than trusting a displayed score. `check()` does exactly that.

---

## API surface (the short list)

```ts
// Load-bearing — start here.
check(params: CheckParams): Promise<CheckResult>
verify(input: VerifyInput, options?: VerifyOptions): Promise<VerifyOutcome>
createAttestation(options: CreateAttestationOptions): Promise<AttestationEnvelope>

// Signed-challenge auth (proving address control).
issueChallenge(options): Challenge
verifyChallenge(options): Promise<VerifyChallengeResult>

// Bonds (BOND.md).
issueBondMessage(options): { message, nonce, expiresAt }
verifyBond(options): Promise<BondResult>
checkBondCoin(options): Promise<...>
bondNullifier(key, audience, outpoint): string
bondFloors(sats, ageBlocks): { sats_floor, days_floor }

// Building blocks.
buildCanonicalMessage(...)
generateAttestationId(msg: string): Promise<string>
publishAttestation({ envelope, npub, relays? })
discoverAttestations({ attestationId | address | identity, relays? })
readAttestations({ attestationId | address | identity, relays? }): { attestations, unread, relays }
verifyIdentity(attestationId, { protocol, identifier }, options?)
```

Full type definitions ship with the package.

---

## Guarantees

- **No custody.** The SDK never touches user funds. It signs messages, it doesn't spend coins.
- **No telemetry.** The SDK makes network calls only to public Bitcoin explorers (mempool.space, blockstream.info) and Nostr relays: the ones you pass in, or `DEFAULT_RELAYS` (`@orangecheck/nostr-core`'s family set, relay.ochk.io among them) when you pass none. `verifyIdentity()` also fetches api.github.com and gist.githubusercontent.com for a GitHub binding, and `https://<domain>/.well-known/orangecheck.txt` for a DNS one. A read from a relay you pass that is not one of `DEFAULT_RELAYS`, however that URL is written, also fetches that relay's NIP-11 document: a GET of the relay's own URL with `ws` made `http`, path kept (`wss://relay.example/nostr` is fetched as `https://relay.example/nostr`), with `Accept: application/nostr+json`. So a page's CSP needs that URL in `connect-src`. Each relay is asked once a call, only once the WebSocket has taken its URL, and never for a relative URL. No OrangeCheck server is in the path for `verify()`.
- **A relay's read ends on a short page.** Each relay is paged through `@orangecheck/nostr-core`'s `readPages`, 500 asked a page, until a page shorter than 100 events or shorter than the largest it sent. A relay that stops before that, having sent something, reads cut off, and a check that rests on it answers `*_unread`; one that stops before sending anything reads no answer. A relay you pass whose NIP-11 `max_limit` is under 100 reads cut off once it sends anything. One that sends fewer than 100 events a REQ, and whose NIP-11 the SDK cannot read (no document, a CSP block, no answer within the read's time), reads complete after its first page, and what lies behind that page is not read. A GET that fails is not tried again within the same call, so `check()` waits on a relay's NIP-11 at most once. Each of `DEFAULT_RELAYS` sends 500 a REQ (measured 2026-12-09): four declare it as their NIP-11 `max_limit`, and nostr-01.yakihonne.com, which declares none, sent 500 when asked for 1000.
- **Offline-verifiable.** Given `(addr, msg, sig)`, anyone — including you, sitting on an island with a Raspberry Pi — can verify.
- **Unknown options throw.** `check()` and `verify()` refuse a key they do not read, so a misspelt `minSats` or `expectedAud` is never ignored.

---

## License

MIT. The protocol specifications are MIT too.

## Links

- **Website**: https://ochk.io
- **Protocol spec**: https://ochk.io/protocol
- **API docs**: https://attest.ochk.io/docs
- **Hosted verifier**: `https://attest.ochk.io/api/check`
