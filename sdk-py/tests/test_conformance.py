"""
Conformance tests — Python SDK must agree with the normative vectors
at github.com/orangecheck/oc-attest-protocol/tree/main/conformance/vectors.

A failure here means either:
  (a) the spec moved: re-run `node conformance/generate.mjs` in the
      oc-protocol repo and re-vendor the vectors/ directory, OR
  (b) the Python SDK drifted: fix canonical.py.

These are the exact same JSON files the TypeScript SDK consumes. If
both SDKs pass, they produce the same `attestation_id` for the same
canonical input — which is the whole point of "open protocol".
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from orangecheck import (
    attestation_id,
    build_canonical_message,
    format_identities,
    parse_identities,
    score_v0,
)

VECTORS_DIR = Path(__file__).parent / "vectors"


def load_vectors() -> list[dict]:
    vectors: list[dict] = []
    for path in sorted(VECTORS_DIR.glob("tv*.json")):
        vectors.append(json.loads(path.read_text()))
    return vectors


VECTORS = load_vectors()


def vectors_of(category: str) -> list[dict]:
    return [v for v in VECTORS if v["category"] == category]


def ids_for(category: str) -> list[str]:
    return [v["id"] for v in vectors_of(category)]


# ─── canonical_message ─────────────────────────────────────────────────────


@pytest.mark.parametrize("vector", vectors_of("canonical_message"), ids=ids_for("canonical_message"))
def test_canonical_message(vector: dict) -> None:
    """Byte-for-byte agreement with the spec's canonical form."""
    inp = vector["input"]
    msg = build_canonical_message(
        address=inp["address"],
        identities=inp.get("identities", []),
        extensions=inp.get("extensions", {}),
        nonce=inp["nonce"],
        issued_at=inp["issued_at"],
    )
    assert msg == vector["expected"]["message"]


# ─── identities_format ─────────────────────────────────────────────────────


@pytest.mark.parametrize("vector", vectors_of("identities_format"), ids=ids_for("identities_format"))
def test_identities_format(vector: dict) -> None:
    assert format_identities(vector["input"]["identities"]) == vector["expected"]["formatted"]


# ─── attestation_id ────────────────────────────────────────────────────────


@pytest.mark.parametrize("vector", vectors_of("attestation_id"), ids=ids_for("attestation_id"))
def test_attestation_id(vector: dict) -> None:
    msg = vector["input"]["message"]
    assert attestation_id(msg) == vector["expected"]["attestation_id"]


# ─── score_v0 ──────────────────────────────────────────────────────────────


@pytest.mark.parametrize("vector", vectors_of("score_v0"), ids=ids_for("score_v0"))
def test_score_v0(vector: dict) -> None:
    inp = vector["input"]
    expected = vector["expected"]["score_v0"]
    got = score_v0(inp["sats_bonded"], inp["days_unspent"])
    # Floating-point tolerance to absorb implementation rounding differences,
    # though at 2dp they should be exact.
    assert abs(got - expected) < 0.01, f"expected {expected}, got {got}"


# ─── reject ────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("vector", vectors_of("reject"), ids=ids_for("reject"))
def test_reject(vector: dict) -> None:
    inp = vector["input"]
    reason = vector["expected"]["reason_contains"]
    with pytest.raises(ValueError) as exc:
        format_identities(inp["identities"])
    assert re.search(reason, str(exc.value), re.IGNORECASE), (
        f"expected error to mention {reason!r}, got {exc.value!r}"
    )


# ─── bip322_signature — real verification via the `bip322` Rust-backed lib ──


@pytest.mark.parametrize(
    "vector", vectors_of("bip322_signature"), ids=ids_for("bip322_signature")
)
def test_bip322_signature(vector: dict) -> None:
    """
    Real BIP-322 verification via the `bip322` package (Python ↔ Rust
    bridge around the bitcoin + secp256k1 crates). With the `[verify]`
    extra installed, the Python SDK now exercises tv21-tv23 end-to-end
    — matching the TypeScript SDK's coverage exactly.
    """
    from orangecheck import verify_bip322_signature

    if verify_bip322_signature is None:
        pytest.skip("install orangecheck[verify] to exercise BIP-322 vectors")

    inp = vector["input"]
    expected = vector["expected"]["valid"]
    got = verify_bip322_signature(inp["address"], inp["message"], inp["signature"])
    assert got is expected, (
        f"{vector['id']}: expected valid={expected}, got {got} "
        f"(description: {vector['description']})"
    )


# ─── key_holder_check (SPEC §7.1 step 4, Appendix A.3) ─────────────────────
#
# tv38–tv41 give the verdict KEY-HOLDER.md §8 gives for a signature that
# verifies. This SDK verifies attestations and challenges on the host it calls,
# so the host judges, not this package: each code must be one that the method
# answering it documents, on both clients. A vector that adds the check fails
# the set below until it is placed.

HOST_CHECKED = {"tv38", "tv39", "tv40", "tv41"}


def test_key_holder_vectors_are_the_host_checked_set() -> None:
    assert {v["id"] for v in VECTORS if "key_holder_check" in v} == HOST_CHECKED


@pytest.mark.parametrize(
    "vector",
    [v for v in VECTORS if v["id"] in HOST_CHECKED],
    ids=[v["id"] for v in VECTORS if v["id"] in HOST_CHECKED],
)
def test_key_holder_codes_are_documented(vector: dict) -> None:
    from orangecheck import AsyncClient, Client

    assert vector["category"] == "bip322_signature"
    assert vector["expected"]["valid"] is True
    kc = vector["key_holder_check"]
    cases = kc["cases"] if "cases" in kc else [kc]
    challenge = vector["input"]["message"].startswith("orangecheck-auth\n")
    method = "challenge_verify" if challenge else "verify"
    codes = [c["code"] for c in cases if c["code"] is not None]
    assert codes, f"{vector['id']}: no code to look for"
    for client in (Client, AsyncClient):
        doc = getattr(client, method).__doc__ or ""
        for code in codes:
            assert f"``{code}``" in doc, f"{client.__name__}.{method} does not document {code}"


# ─── bonds (BOND.md) ───────────────────────────────────────────────────────


@pytest.mark.parametrize("vector", vectors_of("bond_message"), ids=ids_for("bond_message"))
def test_bond_message(vector: dict) -> None:
    """The same eight lines and the same id as the TypeScript SDK."""
    from orangecheck import BondFields, bond_id, build_bond_message, parse_bond_message

    fields = BondFields(**vector["input"])
    msg = build_bond_message(fields)
    assert msg == vector["expected"]["canonical"]
    assert bond_id(msg) == vector["expected"]["bond_id"]
    assert parse_bond_message(msg) == fields


@pytest.mark.parametrize("vector", vectors_of("bond_nullifier"), ids=ids_for("bond_nullifier"))
def test_bond_nullifier(vector: dict) -> None:
    from orangecheck import bond_nullifier

    inp = vector["input"]
    key = bytes.fromhex(inp["key"])
    got = [bond_nullifier(key, a, inp["outpoint"]) for a in inp["audiences"]]
    assert got == vector["expected"]["nullifiers"]


@pytest.mark.parametrize("vector", vectors_of("bond_floors"), ids=ids_for("bond_floors"))
def test_bond_floors(vector: dict) -> None:
    from orangecheck import bond_floors

    got = [bond_floors(c["sats"], c["age_blocks"]) for c in vector["input"]["cases"]]
    assert got == vector["expected"]["floors"]


@pytest.mark.parametrize("vector", vectors_of("bond_signature"), ids=ids_for("bond_signature"))
def test_bond_signature(vector: dict) -> None:
    from datetime import datetime

    from orangecheck import verify_bip322_signature, verify_bond_signature

    if verify_bip322_signature is None:
        pytest.skip("install orangecheck[verify] to exercise bond signature vectors")

    def at(s: str) -> datetime:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))

    inp = vector["input"]
    for i, b in enumerate(inp.get("bonds", [])):
        ok, got = verify_bond_signature(b["message"], b["signature"], now=at(inp["now"]))
        assert ok, got
        assert got == vector["expected"]["bond_ids"][i]
    for c in inp.get("cases", []):
        assert verify_bond_signature(c["message"], c["signature"], now=at(c["now"])) == (
            False,
            c["reason"],
        )


# ─── bond: extension (SPEC §2.2) ──────────────────────────────────────────


@pytest.mark.parametrize("vector", vectors_of("bond_extension"), ids=ids_for("bond_extension"))
def test_bond_extension(vector: dict) -> None:
    from orangecheck import read_bond_extension

    values, bonds = vector["input"]["values"], vector["expected"]["bonds"]
    assert [read_bond_extension(v) for v in values] == bonds
    # A signer writes only the values that give an amount.
    for value, bond in zip(values, bonds):
        def build() -> str:
            return build_canonical_message(
                address="bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq",
                identities=[],
                extensions={"bond": value},
                nonce="0011223344556677889900aabbccddee",
                issued_at="2026-04-22T12:00:00Z",
            )

        if bond is None:
            with pytest.raises(ValueError):
                build()
        else:
            assert f"\nbond: {value}\n" in build()


# ─── canonical_form (SPEC §7.1 step 1) ─────────────────────────────────────
# This package has no attestation verifier, so the reasons are the TS SDK's to
# check. Here every signature verifies and the builder writes the control.


@pytest.mark.parametrize("vector", vectors_of("canonical_form"), ids=ids_for("canonical_form"))
def test_canonical_form_signatures(vector: dict) -> None:
    from orangecheck import verify_bip322_signature

    if verify_bip322_signature is None:
        pytest.skip("install orangecheck[verify] to exercise BIP-322 vectors")

    inp = vector["input"]
    for case in inp["cases"]:
        got = verify_bip322_signature(inp["address"], case["message"], case["signature"])
        assert got is vector["expected"]["signatures_valid"], f"{vector['id']}: {case['name']}"


@pytest.mark.parametrize("vector", vectors_of("canonical_form"), ids=ids_for("canonical_form"))
def test_canonical_form_control_is_what_the_builder_writes(vector: dict) -> None:
    controls = [c for c in vector["input"]["cases"] if c["reason"] is None]
    assert len(controls) == 1
    message = controls[0]["message"]
    fields = dict(line.split(": ", 1) for line in message[:-1].split("\n")[1:])
    core = ("identities", "address", "purpose", "nonce", "issued_at", "ack")
    rebuilt = build_canonical_message(
        address=fields["address"],
        identities=parse_identities(fields["identities"]),
        extensions={k: v for k, v in fields.items() if k not in core},
        nonce=fields["nonce"],
        issued_at=fields["issued_at"],
    )
    assert rebuilt == message


# ─── challenge_form (SPEC Appendix A.1) ────────────────────────────────────
# This package verifies challenges through the auth host, so the reasons are
# the TS SDK's to check. Here every signature verifies over the text it covers.


@pytest.mark.parametrize("vector", vectors_of("challenge_form"), ids=ids_for("challenge_form"))
def test_challenge_form_signatures(vector: dict) -> None:
    from orangecheck import verify_bip322_signature

    if verify_bip322_signature is None:
        pytest.skip("install orangecheck[verify] to exercise BIP-322 vectors")

    inp = vector["input"]
    for case in inp["cases"]:
        signed = case.get("signed", case["message"])
        got = verify_bip322_signature(inp["address"], signed, case["signature"])
        assert got is vector["expected"]["signatures_valid"], f"{vector['id']}: {case['name']}"


# ─── value_form (SPEC §2.2) ────────────────────────────────────────────────
# This package has no attestation verifier, so the reasons are the TS SDK's to
# check. Here every signature verifies, and the builder refuses each value that
# is not one line and writes the control.


@pytest.mark.parametrize("vector", vectors_of("value_form"), ids=ids_for("value_form"))
def test_value_form_signatures(vector: dict) -> None:
    from orangecheck import verify_bip322_signature

    if verify_bip322_signature is None:
        pytest.skip("install orangecheck[verify] to exercise BIP-322 vectors")

    inp = vector["input"]
    for case in inp["cases"]:
        got = verify_bip322_signature(inp["address"], case["message"], case["signature"])
        assert got is vector["expected"]["signatures_valid"], f"{vector['id']}: {case['name']}"


@pytest.mark.parametrize("vector", vectors_of("value_form"), ids=ids_for("value_form"))
def test_value_form_builder(vector: dict) -> None:
    inp = vector["input"]
    for case in inp["cases"]:

        def build() -> str:
            return build_canonical_message(
                address=case.get("address", inp["address"]),
                identities=case["identities"],
                extensions=case["extensions"],
                nonce=inp["nonce"],
                issued_at=case.get("issued_at", inp["issued_at"]),
            )

        if case["reason"] is None:
            assert build() == case["message"], f"{vector['id']}: {case['name']}"
        else:
            with pytest.raises(ValueError, match="one line"):
                build()


# ─── value_as_written (SPEC §2.2) ──────────────────────────────────────────
# The reasons are the TS SDK's to check, as above. Here every signature
# verifies, and the builder writes or refuses each case that names one.


@pytest.mark.parametrize("vector", vectors_of("value_as_written"), ids=ids_for("value_as_written"))
def test_value_as_written_signatures(vector: dict) -> None:
    from orangecheck import verify_bip322_signature

    if verify_bip322_signature is None:
        pytest.skip("install orangecheck[verify] to exercise BIP-322 vectors")

    inp = vector["input"]
    for case in inp["cases"]:
        got = verify_bip322_signature(inp["address"], case["message"], case["signature"])
        assert got is vector["expected"]["signatures_valid"], f"{vector['id']}: {case['name']}"


@pytest.mark.parametrize("vector", vectors_of("value_as_written"), ids=ids_for("value_as_written"))
def test_value_as_written_builder(vector: dict) -> None:
    inp = vector["input"]
    held = [case for case in inp["cases"] if "builder" in case]
    assert {case["builder"] for case in held} == {"writes", "refuses"}
    for case in held:

        def build() -> str:
            return build_canonical_message(
                address=inp["address"],
                identities=case["identities"],
                extensions=case["extensions"],
                nonce=inp["nonce"],
                issued_at=inp["issued_at"],
            )

        if case["builder"] == "writes":
            assert build() == case["message"], f"{vector['id']}: {case['name']}"
        else:
            with pytest.raises(ValueError, match="^invalid (bond|identity identifier)"):
                build()


# ─── network_prefix (SPEC §7.1 step 3) ─────────────────────────────────────
# The reasons are the TS SDK's to check, as above. Here every signature
# verifies, and the builder writes or refuses each case.


@pytest.mark.parametrize("vector", vectors_of("network_prefix"), ids=ids_for("network_prefix"))
def test_network_prefix_signatures(vector: dict) -> None:
    from orangecheck import verify_bip322_signature

    if verify_bip322_signature is None:
        pytest.skip("install orangecheck[verify] to exercise BIP-322 vectors")

    for case in vector["input"]["cases"]:
        got = verify_bip322_signature(case["address"], case["message"], case["signature"])
        assert got is vector["expected"]["signatures_valid"], f"{vector['id']}: {case['name']}"


@pytest.mark.parametrize("vector", vectors_of("network_prefix"), ids=ids_for("network_prefix"))
def test_network_prefix_builder(vector: dict) -> None:
    inp = vector["input"]
    assert {case["builder"] for case in inp["cases"]} == {"writes", "refuses"}
    for case in inp["cases"]:

        def build() -> str:
            return build_canonical_message(
                address=case["address"],
                identities=inp["identities"],
                extensions=case["extensions"],
                nonce=inp["nonce"],
                issued_at=inp["issued_at"],
            )

        if case["builder"] == "writes":
            assert build() == case["message"], f"{vector['id']}: {case['name']}"
        else:
            with pytest.raises(ValueError, match="^invalid network"):
                build()


# ─── signature_scheme (SPEC §4) ────────────────────────────────────────────
# This package has no attestation verifier, so the codes are the TS SDK's to
# check. Here each signature verifies exactly when its code is a sig_ok_ one.


@pytest.mark.parametrize("vector", vectors_of("signature_scheme"), ids=ids_for("signature_scheme"))
def test_signature_scheme_signatures(vector: dict) -> None:
    from orangecheck import verify_bip322_signature

    if verify_bip322_signature is None:
        pytest.skip("install orangecheck[verify] to exercise BIP-322 vectors")

    for case in vector["input"]["cases"]:
        got = verify_bip322_signature(case["address"], case["message"], case["signature"])
        assert got is case["code"].startswith("sig_ok_"), f"{vector['id']}: {case['name']}"


# ─── signed_text (SPEC §4.1) ───────────────────────────────────────────────
# This package has no attestation verifier, so the decode_error cases are the
# TS SDK's to check. Here each signature verifies over the text it covers, and
# the signed-text rule bond checks use accepts it over the message exactly
# when its code is a sig_ok_ one.


@pytest.mark.parametrize("vector", vectors_of("signed_text"), ids=ids_for("signed_text"))
def test_signed_text_signatures(vector: dict) -> None:
    from orangecheck import verify_bip322_signature

    if verify_bip322_signature is None:
        pytest.skip("install orangecheck[verify] to exercise BIP-322 vectors")
    from orangecheck.verify_sig import signs_text

    inp = vector["input"]
    for case in inp["cases"]:
        signed = case.get("signed", case["message"])
        assert verify_bip322_signature(inp["address"], signed, case["signature"]), case["name"]
        if case["code"] != "decode_error":
            got = signs_text(inp["address"], case["message"], case["signature"])
            assert got is case["code"].startswith("sig_ok_"), f"{vector['id']}: {case['name']}"


# ─── Cross-impl meta-check ─────────────────────────────────────────────────


def test_vector_set_complete() -> None:
    """Sanity: we have at least one vector in every category the TS SDK
    exercises, so Python and TS are asserting the same shape."""
    categories = {v["category"] for v in VECTORS}
    assert categories == {
        "canonical_message",
        "identities_format",
        "attestation_id",
        "score_v0",
        "reject",
        "bip322_signature",
        "bond_message",
        "bond_signature",
        "bond_nullifier",
        "bond_floors",
        "bond_extension",
        "canonical_form",
        "challenge_form",
        "value_form",
        "value_as_written",
        "network_prefix",
        "signature_scheme",
        "signed_text",
    }
    assert len(VECTORS) >= 28


def test_build_accepts_the_exported_identity_binding() -> None:
    # orangecheck.IdentityBinding (types) and the canonical module's class are
    # separate; the docs build messages with the exported one.
    from orangecheck import IdentityBinding

    kw = dict(address="bc1qalice", nonce="a3f5b8c2d1e4f6a7b8c9d0e1f2a3b4c5",
              issued_at="2026-04-24T06:47:29.977Z")
    exported = build_canonical_message(
        identities=[IdentityBinding(protocol="github", identifier="alice")], **kw
    )
    as_dict = build_canonical_message(
        identities=[{"protocol": "github", "identifier": "alice"}], **kw
    )
    assert exported == as_dict
