# @orangecheck/lock-core

> **Full reference:** [ochk.io/docs/sdk/lock-core](https://ochk.io/docs/sdk/lock-core) — auto-generated from the TypeScript source on every release.
> Hand-written prose below is the high-level overview; the docs site is the source of truth for every export, type, and signature.


Envelope format, canonicalization, `seal`, and `unseal` for [OC Lock](https://github.com/orangecheck/oc-lock-protocol).

## Install

```
npm i @orangecheck/lock-core
```

## Usage

```ts
import { seal, unseal } from '@orangecheck/lock-core';

const env = await seal({
    payload: new TextEncoder().encode('hello'),
    sender: { address: 'bc1qalice…', signMessage: async (m) => walletSignBIP322(m) },
    recipients: [
        { address: 'bc1qbob…', device_id: '…', device_pk: '…' /* from device registry */ },
    ],
});

// Share env as JSON. Recipient later:

const result = await unseal({
    envelope: env,
    device: { device_id: '…', secretKey: localDeviceSecret },
    verifyBip322: async (msg, sig, addr) => { /* your verifier */ },
});
const plaintext = new TextDecoder().decode(result.payload);
```

## Exports

- `seal(input)` → `LockEnvelope`
- `unseal(input)` → `{ payload, envelopeId, sender, authenticated, keyHolder, matchedDeviceId }`. Pass `keyHolder`, a judge such as `@orangecheck/keys` `keyHolderJudge(...).judge`, and a sender whose signature verifies is judged under OC Attest KEY-HOLDER.md §8 with no evidence (SPEC §4.3 step 2, OC Lock 2.7.0). A refused or unread sender still opens, with `authenticated: false`: show `from.address` as a claim, and for `unread` check again later. `keyHolder` is `{ status: 'unchecked' }` without a judge or when the signature was skipped.
- `computeEnvelopeId(envelope)` → the id bytes `unseal` checks and the signature covers (hex-encode to compare with `envelope.id`)
- `canonicalize(value)` / `canonicalBytes(value)` — RFC 8785 JSON canonicalization with OC Lock's `recipients[]` sort rule
- `LockError` — typed error class with protocol-defined `code`
- Full type definitions: `LockEnvelope`, `EnvelopeRecipient`, `DeviceRecord`, etc.
- `@orangecheck/lock-core/directory` — the OC Chat directory rule ([oc-chat-protocol](https://github.com/orangecheck/oc-chat-protocol) §8.2): `claimId`, `repointId`, `directoryDtag`, `channelDirectoryDtag`, `parseDirectoryContent`, `parseChannelDirectoryContent`, `channelId`, `channelClaimId`, `resolveDirectory`, `directoryAnchor`, `esploraCoinReader`.

See [`SPEC.md`](https://github.com/orangecheck/oc-lock-protocol/blob/main/SPEC.md) for the normative spec.
