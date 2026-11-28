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
  with DHKEM(X25519, HKDF-SHA256), HKDF-SHA256 and AES-256-GCM.
- `authorizeText` (README §8): the `oc-keys:authorize:v1` text an identity
  address signs to change its lock credentials after takeover.
- `test-vectors/keys-v1.json`: 98 vectors, the `kx` handover and
  authorization vectors among them.
