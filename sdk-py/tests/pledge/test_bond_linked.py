"""SPEC §8 linkedNow: a wallet linked to the swearer carries the bond, and only a True answer links."""

from __future__ import annotations

from typing import Any

import pytest

from orangecheck.pledge import verify_bond
from orangecheck.pledge.bond import AttestationLookupResult

SWEARER = "bc1qalice"
WALLET = "bc1qwallet"
NOW = "2026-12-31T00:00:00Z"


def _pledge() -> dict[str, Any]:
    return {"swearer": {"address": SWEARER}, "bond": {"attestation_id": "c" * 64, "min_sats": 100, "min_days": 10}}


def _at(address: str = WALLET, spent: bool = False) -> AttestationLookupResult:
    return AttestationLookupResult(address=address, sats_bonded=200, days_unspent=20, utxo_spent_at_or_before_now=spent)


def test_a_linked_wallet_carries_the_bond_and_the_later_checks_still_apply() -> None:
    calls: list[tuple[str, str]] = []

    def linked_now(wallet: str, swearer: str) -> bool:
        calls.append((wallet, swearer))
        return True

    r = verify_bond(pledge=_pledge(), now=NOW, attestation=_at(), linked_now=linked_now)
    assert r.ok is True and r.sats_bonded == 200
    spent = verify_bond(pledge=_pledge(), now=NOW, attestation=_at(spent=True), linked_now=linked_now)
    assert spent.ok is False and spent.code == "E_BOND_SPENT"
    assert calls == [(WALLET, SWEARER), (WALLET, SWEARER)]


@pytest.mark.parametrize("answer", [False, None, {"accept": True}, "linked", 1])
def test_anything_but_true_is_no_link(answer: Any) -> None:
    r = verify_bond(pledge=_pledge(), now=NOW, attestation=_at(), linked_now=lambda w, s: answer)
    assert r.ok is False and r.code == "E_BOND_ADDRESS_MISMATCH"
    assert r.message.endswith("and is not a wallet linked to it now")


def test_without_linked_now_a_wallet_is_a_mismatch() -> None:
    r = verify_bond(pledge=_pledge(), now=NOW, attestation=_at())
    assert r.ok is False and r.code == "E_BOND_ADDRESS_MISMATCH"
    assert r.message == f"attestation.address ({WALLET}) != pledge.swearer.address ({SWEARER})"


def test_it_is_not_asked_when_the_attestation_is_the_swearers_own() -> None:
    asked: list[tuple[str, str]] = []

    def linked_now(wallet: str, swearer: str) -> bool:
        asked.append((wallet, swearer))
        return False

    r = verify_bond(pledge=_pledge(), now=NOW, attestation=_at(address=SWEARER), linked_now=linked_now)
    assert r.ok is True
    assert asked == []


def test_a_linked_now_that_raises_is_no_link() -> None:
    def linked_now(wallet: str, swearer: str) -> bool:
        raise RuntimeError("relay read failed")

    r = verify_bond(pledge=_pledge(), now=NOW, attestation=_at(), linked_now=linked_now)
    assert r.ok is False and r.code == "E_BOND_ADDRESS_MISMATCH"
    assert r.message == (
        f"attestation.address ({WALLET}) != pledge.swearer.address ({SWEARER}),"
        " and is not a wallet linked to it now"
    )


def test_an_interrupt_in_linked_now_is_not_an_answer() -> None:
    def linked_now(wallet: str, swearer: str) -> bool:
        raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        verify_bond(pledge=_pledge(), now=NOW, attestation=_at(), linked_now=linked_now)
