"""
Bond verification — SPEC §8.

Mirrors the TS SDK's verifyBond. The SDK ships the algorithm; the chain
accessor (``AttestationLookup``) is supplied by the caller. No bundled
Bitcoin RPC client by design — the caller wires Esplora, mempool.space,
bitcoind, ``orangecheck.check``, or whatever fits their runtime.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Literal, Optional, Union

from .canonical import _is_count, _json_int


@dataclass(frozen=True)
class AttestationLookupResult:
    """Resolved attestation state at the verifier's clock."""

    address: str
    sats_bonded: int
    days_unspent: int
    utxo_spent_at_or_before_now: bool


# Synchronous and async lookup callables both supported.
AttestationLookup = Callable[
    [str, str], "Union[Optional[AttestationLookupResult], Awaitable[Optional[AttestationLookupResult]]]"
]


@dataclass(frozen=True)
class VerifyBondOk:
    ok: Literal[True]
    sats_bonded: int
    days_unspent: int


@dataclass(frozen=True)
class VerifyBondErr:
    ok: Literal[False]
    code: Literal[
        "E_BOND_NOT_FOUND",
        "E_BOND_ADDRESS_MISMATCH",
        "E_BOND_SPENT",
        "E_BOND_INSUFFICIENT_SATS",
        "E_BOND_INSUFFICIENT_DAYS",
    ]
    message: str


VerifyBondResult = Union[VerifyBondOk, VerifyBondErr]

# SPEC §8 ``linkedNow(wallet, swearer)``: only a return of ``True`` counts as a link.
LinkedNow = Callable[[str, str], bool]


def _is_linked(linked_now: LinkedNow, wallet: str, swearer: str) -> bool:
    # A read that failed has not read wallet links, and SPEC §8 takes that as no link.
    try:
        return linked_now(wallet, swearer) is True
    except Exception:
        return False


def _err(code: Any, message: str) -> VerifyBondErr:
    return VerifyBondErr(ok=False, code=code, message=message)


def verify_bond(
    *,
    pledge: dict[str, Any],
    now: str,
    attestation: Optional[AttestationLookupResult],
    linked_now: Optional[LinkedNow] = None,
) -> VerifyBondResult:
    """Synchronous bond verification.

    Unlike the TS SDK's ``verifyBond`` which takes an async ``lookup``, the
    Python flavour takes a pre-resolved ``attestation`` (or ``None``) so
    callers can keep their lookup synchronous OR pre-resolve it. The
    decision tree (§8) is identical.

    ``linked_now(wallet, swearer)`` is SPEC §8's optional step, asked only
    when the attestation's address is not the swearer's. Return ``True`` only
    when OC Attest KEY-HOLDER.md §8.1 accepts the wallet's link to the swearer
    as of your own clock, not ``now``; any other answer is no link, and so is
    an exception it raises, as in pledge-core and agent-core. Without it, any
    address other than the swearer's fails with ``E_BOND_ADDRESS_MISMATCH``,
    which is conformant.
    """
    bond = pledge["bond"]
    # A floor that is not a whole number cannot be shown to be met (int() would read "5" or Arabic-Indic digits).
    min_sats = _json_int(bond.get("min_sats"))
    if not _is_count(min_sats):
        return _err("E_BOND_INSUFFICIENT_SATS", "pledge.bond.min_sats is not a non-negative integer")
    min_days = _json_int(bond.get("min_days"))
    if not _is_count(min_days):
        return _err("E_BOND_INSUFFICIENT_DAYS", "pledge.bond.min_days is not a non-negative integer")

    if attestation is None:
        return _err("E_BOND_NOT_FOUND", f"attestation {bond['attestation_id']} not found")

    swearer_address: str = pledge["swearer"]["address"]
    if attestation.address != swearer_address and not (
        linked_now is not None and _is_linked(linked_now, attestation.address, swearer_address)
    ):
        return _err(
            "E_BOND_ADDRESS_MISMATCH",
            f"attestation.address ({attestation.address}) != pledge.swearer.address ({swearer_address})"
            + ("" if linked_now is None else ", and is not a wallet linked to it now"),
        )

    if attestation.utxo_spent_at_or_before_now:
        return _err("E_BOND_SPENT", "bonded UTXO spent at or before verifier now")

    if attestation.sats_bonded < min_sats:
        return _err(
            "E_BOND_INSUFFICIENT_SATS",
            f"sats_bonded ({attestation.sats_bonded}) < min_sats ({bond['min_sats']})",
        )

    if attestation.days_unspent < min_days:
        return _err(
            "E_BOND_INSUFFICIENT_DAYS",
            f"days_unspent ({attestation.days_unspent}) < min_days ({bond['min_days']})",
        )

    # Mark `now` as intentionally unused at the algorithm level — `now` is
    # already baked into the `attestation_lookup` semantics by the caller
    # (sats_bonded / days_unspent are clock-relative). Keeping `now` in the
    # signature for parity with the TS SDK's `verifyBond({pledge, now, lookup})`.
    _ = now

    return VerifyBondOk(ok=True, sats_bonded=attestation.sats_bonded, days_unspent=attestation.days_unspent)
