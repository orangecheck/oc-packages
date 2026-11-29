"""
Resolution-grammar validation — SPEC §3.4.

The seven mechanisms each have a fixed-shape query string. This module
validates that a query conforms to its mechanism's grammar at the regex
level. Full evaluation against public state (chain RPC, HTTP, DNS-over-
HTTPS, Nostr, Vote tally) is out of scope — the SDK stays pure.

``self_proof`` is explicitly refused (§3.4.8). ``stamp_published`` stays in
the set but is refused (§3.4.4): a stamp's time is its signer's claim, and
nothing bounds it until OC Stamp defines an anchor over the signed stamp.
Mirrors the TS SDK's src/resolution.ts.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal, Union

from .._text import JS_DOT, js_pattern, js_regex, js_strip
from ._utc import unreal_time
from .canonical import utf8_bytes

ResolutionMechanism = Literal[
    "chain_state",
    "counterparty_signs",
    "nostr_event_exists",
    "stamp_published",
    "http_get_hash",
    "dns_record",
    "vote_resolves",
]

_ALLOWED: tuple[ResolutionMechanism, ...] = (
    "chain_state",
    "counterparty_signs",
    "nostr_event_exists",
    "stamp_published",
    "http_get_hash",
    "dns_record",
    "vote_resolves",
)
_REFUSED = ("self_proof",)


_CHAIN_STATE_ATOM = js_regex(
    "|".join(
        [
            r"block\(\d+\)\.hash\.startsWith\([0-9a-fA-F]+\)",
            r"block\(\d+\)\.exists",
            r"tx\([0-9a-fA-F]{64}\)\.confirmed",
            r"tx\([0-9a-fA-F]{64}\)\.confirmations\s*>=\s*\d+",
            r"address\([^)]+\)\.balance\s*(?:>=|<=|<|>|==)\s*\d+(?:\s+AT\s+block\(\d+\))?",
            r"address\([^)]+\)\.utxo_count\s*(?:>=|<=|<|>|==)\s*\d+",
        ]
    )
)
_CHAIN_STATE_ATOM_FULL = js_regex(rf"^(?:{_CHAIN_STATE_ATOM.pattern})$")

_COUNTERPARTY_SIGNS_RE = js_regex(
    r"^counterparty\([^)]+\)\s+signs\s+outcome\s+over\s+pledge_id$"
)

_NOSTR_EVENT_EXISTS_RE = js_regex(
    r"^kind=\d+\s+author=\S+(?:\s+tag\([^)]+\)=\S+)?\s+created_at_before=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$"
)

_HTTP_GET_HASH_RE = js_regex(r"^GET\s+https://\S+\s+body_sha256\s*==\s*[0-9a-f]{64}$")

_DNS_RECORD_RE = js_regex(r"^(?:A|AAAA|TXT|CAA|MX|CNAME)\s+\S+\s*==\s*\S" + JS_DOT + "*$")

_VOTE_RESOLVES_RE = js_regex(
    r"^poll_id=[0-9a-f]{64}\s+option=\S+\s+threshold=(?:0(?:\.\d+)?|1(?:\.0+)?)$"
)


@dataclass(frozen=True)
class ResolutionOk:
    ok: Literal[True]
    mechanism: ResolutionMechanism


@dataclass(frozen=True)
class ResolutionErr:
    ok: Literal[False]
    code: Literal["E_RESOLUTION_UNKNOWN", "E_RESOLUTION_NONDETERMINISTIC"]
    reason: str


ResolutionValidateResult = Union[ResolutionOk, ResolutionErr]


#: Why ``stamp_published`` is refused, as a pledge rule or as an outcome's evidence.
STAMP_PUBLISHED_REFUSED = (
    "stamp_published is refused until OC Stamp defines an anchor over the signed stamp: "
    "a stamp's time is its signer's claim, so no verifier can tell whether it met the "
    "deadline (SPEC §3.4.4)"
)


def _non_det(reason: str) -> ResolutionErr:
    return ResolutionErr(ok=False, code="E_RESOLUTION_NONDETERMINISTIC", reason=reason)


def validate_resolution_query(mechanism: str, query: str) -> ResolutionValidateResult:
    """Validate ``(mechanism, query)`` against SPEC §3.4. Returns ok+mechanism
    for the six mechanisms a verifier can decide, with conforming queries; an
    error otherwise. ``self_proof`` (§3.4.8) and ``stamp_published`` (§3.4.4)
    are refused."""
    if mechanism in _REFUSED:
        return ResolutionErr(
            ok=False,
            code="E_RESOLUTION_NONDETERMINISTIC",
            reason=f'mechanism "{mechanism}" is explicitly refused (SPEC §3.4.8 / WHY §H3)',
        )
    if mechanism not in _ALLOWED:
        return ResolutionErr(
            ok=False,
            code="E_RESOLUTION_UNKNOWN",
            reason=f'mechanism "{mechanism}" is not in the SPEC §3.4 set',
        )

    if "\n" in query or "\r" in query:
        return _non_det("query must be a single line (no LF or CR)")
    if len(utf8_bytes(query)) > 1024:
        return _non_det("query exceeds 1024 UTF-8 bytes")

    # Per-mechanism dispatch with literal-string returns so mypy doesn't
    # have to narrow `mechanism` from str → ResolutionMechanism. Each branch
    # passes the matching Literal value directly. mypy on any supported
    # version is happy; no cast / narrowing helper needed.
    if mechanism == "chain_state":
        for part in re.split(js_pattern(r"\s+AND\s+"), query):
            if not _CHAIN_STATE_ATOM_FULL.fullmatch(js_strip(part)):
                return _non_det(f'chain_state predicate not in §3.4.1 grammar: "{part}"')
        return ResolutionOk(ok=True, mechanism="chain_state")
    if mechanism == "counterparty_signs":
        return (
            ResolutionOk(ok=True, mechanism="counterparty_signs")
            if _COUNTERPARTY_SIGNS_RE.fullmatch(query)
            else _non_det("counterparty_signs query must match §3.4.2 canonical form")
        )
    if mechanism == "nostr_event_exists":
        if not _NOSTR_EVENT_EXISTS_RE.fullmatch(query):
            return _non_det("nostr_event_exists query not in §3.4.3 grammar")
        unreal = unreal_time(query[-20:])
        if unreal is not None:
            return _non_det(f"created_at_before is not a real UTC time: {unreal} (§0)")
        return ResolutionOk(ok=True, mechanism="nostr_event_exists")
    if mechanism == "stamp_published":
        return _non_det(STAMP_PUBLISHED_REFUSED)
    if mechanism == "http_get_hash":
        return (
            ResolutionOk(ok=True, mechanism="http_get_hash")
            if _HTTP_GET_HASH_RE.fullmatch(query)
            else _non_det("http_get_hash query not in §3.4.5 grammar")
        )
    if mechanism == "dns_record":
        return (
            ResolutionOk(ok=True, mechanism="dns_record")
            if _DNS_RECORD_RE.fullmatch(query)
            else _non_det("dns_record query not in §3.4.6 grammar")
        )
    if mechanism == "vote_resolves":
        return (
            ResolutionOk(ok=True, mechanism="vote_resolves")
            if _VOTE_RESOLVES_RE.fullmatch(query)
            else _non_det("vote_resolves query not in §3.4.7 grammar")
        )
    # Unreachable — exhaustive over the Literal union (the _ALLOWED check
    # above gates entry to this dispatch).
    return _non_det(f"unhandled mechanism {mechanism!r}")
