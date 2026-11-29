"""
SPEC §0: every time names a real UTC second, each impossible one refused by
name. pledge-core's src/utc.test.ts holds the same cases and reasons.
"""

from __future__ import annotations

from typing import Any

import pytest

from orangecheck.pledge import (
    read_abandonment_input,
    read_outcome_input,
    validate_pledge_input,
    validate_resolution_query,
)
from orangecheck.pledge._utc import unreal_time
from orangecheck.pledge.canonical import (
    AbandonmentCanonicalInput,
    outcome_input_from_dict,
    pledge_input_from_dict,
)

UNREAL = [
    ("2026-02-30T00:00:00Z", "2026-02 has no day 30"),
    ("2026-02-29T00:00:00Z", "2026-02 has no day 29"),
    ("1900-02-29T00:00:00Z", "1900-02 has no day 29"),
    ("2026-04-31T00:00:00Z", "2026-04 has no day 31"),
    ("2026-01-00T00:00:00Z", "2026-01 has no day 00"),
    ("2026-13-01T00:00:00Z", "month 13 does not exist"),
    ("2026-00-01T00:00:00Z", "month 00 does not exist"),
    ("2026-01-01T24:00:00Z", "hour 24 does not exist"),
    ("2026-01-01T23:60:00Z", "minute 60 does not exist"),
    ("2026-06-30T23:59:60Z", "second 60 is refused: this spec has no leap second"),
]
REAL = [
    "2028-02-29T12:00:00Z",
    "2000-02-29T00:00:00Z",
    "2026-12-31T23:59:59Z",
    "2026-01-01T00:00:00Z",
    "0000-01-01T00:00:00Z",
]


@pytest.mark.parametrize(("iso", "why"), UNREAL)
def test_unreal_time_is_refused_by_name(iso: str, why: str) -> None:
    assert unreal_time(iso) == why


@pytest.mark.parametrize("iso", REAL)
def test_a_real_utc_second_passes(iso: str) -> None:
    assert unreal_time(iso) is None


PLEDGE: dict[str, Any] = {
    "swearer": "bc1qcarol000000000000000000000000000000000",
    "proposition": "I will ship it.",
    "resolution": {"mechanism": "chain_state", "query": "block(900000).exists"},
    "resolves_at": {"time": "2026-06-01T00:00:00Z"},
    "expires_at": "2026-06-15T00:00:00Z",
    "bond": {"attestation_id": "3" * 64, "min_sats": 1, "min_days": 1},
    "counterparty": None,
    "dispute": {"mechanism": None, "params": None},
    "remediation": "breach_recorded",
    "sworn_at": "2026-04-20T09:00:00Z",
    "nonce": "fedcba9876543210fedcba9876543210",
}
OUTCOME: dict[str, Any] = {
    "pledge_id": "a" * 64,
    "outcome": "kept",
    "resolved_at": "2026-06-02T00:00:00Z",
    "resolved_by": "deterministic",
    "evidence": {"mechanism": "chain_state", "result": "true", "witness": "w"},
    "dispute_window_ends_at": "2026-06-09T00:00:00Z",
}


def _reason(v: Any) -> Any:
    return None if v.ok else v.reason


def _pledge(**kw: Any) -> Any:
    return validate_pledge_input(pledge_input_from_dict({**PLEDGE, **kw}))


def _outcome(**kw: Any) -> Any:
    return read_outcome_input(outcome_input_from_dict({**OUTCOME, **kw}))


def test_in_a_pledge() -> None:
    assert _pledge().ok
    assert _reason(_pledge(sworn_at="2026-02-30T09:00:00Z")) == (
        "sworn_at is not a real UTC time: 2026-02 has no day 30 (SPEC §0)"
    )
    assert _reason(_pledge(expires_at="2026-06-15T24:00:00Z")) == (
        "expires_at is not a real UTC time: hour 24 does not exist (SPEC §0)"
    )
    assert _reason(_pledge(resolves_at={"time": "2026-13-01T00:00:00Z"})) == (
        "resolves_at.time is not a real UTC time: month 13 does not exist (SPEC §0)"
    )


def test_in_an_outcome_and_an_abandonment() -> None:
    assert _outcome().ok
    assert _reason(_outcome(resolved_at="2026-06-31T00:00:00Z")) == (
        "resolved_at is not a real UTC time: 2026-06 has no day 31 (SPEC §0)"
    )
    assert _reason(_outcome(dispute_window_ends_at="2026-06-09T00:00:60Z")) == (
        "dispute_window_ends_at is not a real UTC time: second 60 is refused: "
        "this spec has no leap second (SPEC §0)"
    )
    abandonment = AbandonmentCanonicalInput(
        pledge_id="a" * 64, abandoned_at="2026-05-01T00:60:00Z", reason="r"
    )
    assert _reason(read_abandonment_input(abandonment)) == (
        "abandoned_at is not a real UTC time: minute 60 does not exist (SPEC §0)"
    )


def test_in_a_nostr_event_exists_query() -> None:
    def q(t: str) -> str:
        return f"kind=1 author={'b' * 64} created_at_before={t}"

    assert validate_resolution_query("nostr_event_exists", q("2026-06-01T00:00:00Z")).ok
    r = validate_resolution_query("nostr_event_exists", q("2026-02-30T00:00:00Z"))
    assert not r.ok
    assert r.code == "E_RESOLUTION_NONDETERMINISTIC"
    assert r.reason == "created_at_before is not a real UTC time: 2026-02 has no day 30 (§0)"


def test_expires_at_may_equal_resolves_at_never_precede_it() -> None:
    assert _pledge(expires_at="2026-06-01T00:00:00Z").ok
    assert _reason(_pledge(expires_at="2026-05-31T23:59:59Z")) == (
        "expires_at (2026-05-31T23:59:59Z) is before resolves_at (2026-06-01T00:00:00Z)"
    )


def test_expires_at_is_not_compared_with_a_block() -> None:
    assert _pledge(resolves_at={"block": 920000}, expires_at="2020-01-01T00:00:00Z").ok

