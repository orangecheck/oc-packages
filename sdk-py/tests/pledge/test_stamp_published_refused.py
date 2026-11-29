"""
SPEC §3.4.4: stamp_published is refused until OC Stamp defines an anchor over
the signed stamp. A stamp's time is its signer's claim, so no verifier can tell
whether it met the deadline. Refused as a pledge's rule and as an outcome's
evidence, by the producers and by the verifiers.

Ported from pledge-core's resolution, field-rules and outcome tests.
"""

from __future__ import annotations

from typing import Any

import pytest

from orangecheck.pledge import (
    PledgeError,
    compute_outcome_id,
    compute_pledge_id,
    create_outcome,
    create_pledge,
    pledge_input_from_dict,
    validate_pledge_input,
    validate_resolution_query,
    verify_outcome,
    verify_pledge,
    wrap_outcome_envelope,
)
from orangecheck.pledge.canonical import OutcomeCanonicalInput, OutcomeEvidence

SWEARER = "bc1qswearer00000000000000000000000000000000"
REFUSED = "E_RESOLUTION_NONDETERMINISTIC: stamp_published is refused"
STAMP_QUERY = f"stamp(content_hash=sha256:{'a' * 64}, signer={SWEARER})"

PLEDGE: dict[str, Any] = {
    "swearer": SWEARER,
    "proposition": "I will publish the report.",
    "resolution": {"mechanism": "stamp_published", "query": STAMP_QUERY},
    "resolves_at": {"time": "2027-01-01T00:00:00Z"},
    "expires_at": "2027-02-01T00:00:00Z",
    "bond": {"attestation_id": "c" * 64, "min_sats": 1000, "min_days": 1},
    "counterparty": None,
    "dispute": {"mechanism": None, "params": None},
    "remediation": "breach_recorded",
    "sworn_at": "2026-10-20T00:00:00Z",
    "nonce": "0123456789abcdef0123456789abcdef",
}


@pytest.mark.parametrize(
    "query",
    [
        STAMP_QUERY,
        f"stamp(content_hash=sha256:{'b' * 64}, signer=bc1qbob)",
        "stamp(content_hash=sha256:" + "0" * 64 + ", signer=" + SWEARER + ")",
    ],
)
def test_the_rule_is_refused_however_well_formed(query: str) -> None:
    r = validate_resolution_query("stamp_published", query)
    assert not r.ok
    assert r.code == "E_RESOLUTION_NONDETERMINISTIC"
    assert r.reason.startswith("stamp_published is refused")


def test_a_pledge_naming_it_is_malformed() -> None:
    v = validate_pledge_input(pledge_input_from_dict(PLEDGE))
    assert not v.ok
    assert v.reason.startswith(REFUSED)


def test_create_pledge_will_not_make_one() -> None:
    args = {k: v for k, v in PLEDGE.items() if k != "remediation"}
    with pytest.raises(PledgeError) as e:
        create_pledge(**args)
    assert e.value.code == "E_PLEDGE_MALFORMED"
    assert str(e.value).startswith(REFUSED)


def test_verify_pledge_refuses_one_made_before_the_rule() -> None:
    canon = pledge_input_from_dict(PLEDGE)
    env = {
        "v": 1,
        "kind": "pledge",
        "id": compute_pledge_id(canon),
        **PLEDGE,
        "swearer": {"address": SWEARER, "alg": "bip322"},
        "sig": {"alg": "bip322", "pubkey": SWEARER, "value": "AAAA"},
    }
    r = verify_pledge(env, skip_signature_verification=True, skip_delegation_verification=True)
    assert not r.ok
    assert r.code == "E_PLEDGE_MALFORMED"
    assert r.message.startswith(REFUSED)


OUTCOME = {
    "pledge_id": "a" * 64,
    "outcome": "kept",
    "resolved_at": "2027-01-02T00:00:00Z",
    "resolved_by": "deterministic",
    "evidence": {"mechanism": "stamp_published", "result": "true", "witness": "stamp=abc"},
    "dispute_window_ends_at": "2027-01-09T00:00:00Z",
}


def _outcome_canon() -> OutcomeCanonicalInput:
    return OutcomeCanonicalInput(
        pledge_id=OUTCOME["pledge_id"],
        outcome=OUTCOME["outcome"],
        resolved_at=OUTCOME["resolved_at"],
        resolved_by=OUTCOME["resolved_by"],
        evidence=OutcomeEvidence(**OUTCOME["evidence"]),
        dispute_window_ends_at=OUTCOME["dispute_window_ends_at"],
    )


def test_create_outcome_and_wrap_will_not_make_one() -> None:
    with pytest.raises(PledgeError) as e:
        create_outcome(**OUTCOME)
    assert e.value.code == "E_OUTCOME_MALFORMED"
    assert str(e.value).startswith(REFUSED)
    with pytest.raises(PledgeError) as w:
        wrap_outcome_envelope(_outcome_canon())
    assert str(w.value).startswith(REFUSED)


def test_verify_outcome_refuses_one_made_before_the_rule() -> None:
    env = {
        "v": 1,
        "kind": "pledge-outcome",
        "id": compute_outcome_id(_outcome_canon()),
        **OUTCOME,
        "sig": None,
    }
    r = verify_outcome(env, skip_signature_verification=True, skip_resolver_authorization=True)
    assert not r.ok
    assert r.code == "E_OUTCOME_MALFORMED"
    assert r.message.startswith(REFUSED)


def test_a_placeholder_query_is_malformed_as_in_pledge_core() -> None:
    # SPEC §3.4: resolution.query MUST match the grammar of its mechanism.
    v = validate_pledge_input(
        pledge_input_from_dict({**PLEDGE, "resolution": {"mechanism": "chain_state", "query": "q"}})
    )
    assert not v.ok
    assert v.reason.startswith("E_RESOLUTION_NONDETERMINISTIC: chain_state")
