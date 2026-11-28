# Changelog

All notable changes to **`@orangecheck/keys`** will be documented in this file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/). README.md is the normative text
until it moves to a spec repo, and `test-vectors/keys-v1.json` pins it.

## [Unreleased]

### Added

- The two secrets, their derivations, the passkey and phrase locks, and the
  binding, takeover, retire, issuer and wallet-link records with the
  key-holder rule (README §1-§6), with one call per step of a key's life.
- The handover (README §7): `openCustodySeal` for the opener, `sealHandover`,
  and `newFrameKey` and `openHandover` for the key frame, on HPKE base mode
  with DHKEM(X25519, HKDF-SHA256), HKDF-SHA256 and AES-256-GCM. Its X25519
  does not need WebCrypto's. A private key is its 32 bytes, or the frame's as
  `newFrameKey` made it; any other key object is `malformed`.
- `forgetFrameKey` (README §7): the frame ends its key once the handover is
  open; its bytes are zeroed and it opens nothing after.
- `jobText` and `requestText` (README §7): the texts ochk.io's handover key
  signs for each job and the opener's key signs for each call, both Ed25519.
- The lock authorization (README §3, KEY-HOLDER §3.2): `authorizeText` and
  `authorizeSign` for the key frame, `checkAuthorize` for ochk.io, over the
  `oc-keys:authorize:v1` text that adding or removing a passkey and storing
  the phrase copy each need, signed by the identity address. The check reads
  the key holder before the signature.
- `test-vectors/keys-v1.json`: 104 vectors, the `kx` handover, `ko` opener
  text and `ka` lock authorization vectors among them.
