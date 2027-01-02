"""
Helpers for a site's own backend when it signs people in with ochk.app.

Three jobs, the same wire formats as ``@orangecheck/me-client``:

    from orangecheck import verify_session, sign_event, verify_webhook

    session = verify_session(token, audience="https://your-site.example")
    header = sign_event(signing_secret, body)          # X-OC-Signature
    event = verify_webhook(request.headers, raw_body, project=project_key)

    # Refuse a session the person ended everywhere (one list per process):
    revocations = RevocationList(project_key, signing_secret)
    session = verify_session(token, audience, revocations=revocations, method=request.method)

Both SDKs are held to one set of vectors
(``me-client/test-vectors/integrator.json``), so they accept and refuse the
same tokens, signatures and deliveries.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import logging
import math
import os
import re
import calendar
import threading
import time
import warnings
import weakref
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any, Optional, Union
from urllib.parse import quote

import httpx
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from ._text import js_strip
from .errors import OrangeCheckError

#: The auth host. Sign-in tokens name it as ``iss``; its key set signs them.
SESSION_ISSUER = "https://ochk.io"
SESSION_JWKS_URL = "https://ochk.io/.well-known/jwks.json"
#: me.ochk.io signs webhook deliveries with its own key (the path is historical).
WEBHOOK_JWKS_URL = "https://me.ochk.io/api/dev-jwks"

_JWKS_TTL_SECONDS = 3600
#: How old a key set may be and still stand in for one that can't be fetched.
_JWKS_MAX_STALE_SECONDS = 6 * 3600
_FORCED_REFRESH_MIN_SECONDS = 60
#: After a failed fetch, how long requests use what is held before the next try.
_JWKS_RETRY_SECONDS = 10


class InvalidSession(OrangeCheckError):
    """The sign-in token did not verify. ``reason`` says why, in one word."""

    def __init__(self, reason: str, message: str | None = None):
        super().__init__(message or f"session token refused: {reason}")
        self.reason = reason


class SessionEnded(InvalidSession):
    """The person ended this session everywhere: signed out everywhere, removed a passkey or deleted the account."""

    def __init__(self) -> None:
        super().__init__("ended", "session token refused: the person ended it")


class InvalidWebhook(OrangeCheckError):
    """The webhook delivery did not verify. ``reason`` says why, in one word."""

    def __init__(self, reason: str, message: str | None = None):
        super().__init__(message or f"webhook refused: {reason}")
        self.reason = reason


@dataclass(frozen=True)
class Session:
    """A verified sign-in. ``did_oc`` is the person: key your user records on it.

    Keep each session's ``rh`` with the user too: after the person merges two
    accounts, ``match_merged_user`` finds their row by it.

    ``sub`` is ochk.io's internal id for the account, for its list of ended
    sessions. It is not the ``sub`` a webhook names the person by.
    """

    sub: str
    did_oc: str
    jti: str
    aud: Union[str, list[str]]
    iat: Optional[int]
    exp: int
    #: Coin backing, when the person backed their account (see require-bond).
    oc_bond: Optional[dict[str, Any]] = None
    claims: dict[str, Any] = field(default_factory=dict)
    #: The token's revocation handle on its audience's list of ended sessions.
    rh: Optional[str] = None
    #: This site's handles for accounts merged into this one (see match_merged_user).
    merged_rh: tuple[str, ...] = ()


# ─── key sets ────────────────────────────────────────────────────────────


def _clock() -> float:
    """Seconds on a clock that never steps back."""
    return time.monotonic()


def _since(mono: float, wall: float) -> float:
    """Seconds since a moment stamped on both clocks: the longer reading. Every cache
    here measures how long it has held a copy, and how long since a failed read, this
    way, so neither a wall clock set back nor a pause the monotonic clock slept
    through (a suspended host) can stretch a minute, a wait or a stand-in."""
    return max(_clock() - mono, time.time() - wall)


def _finite(v: Any) -> bool:
    """A JSON number Node reads as one: not a bool, not NaN, not infinite, not past a double."""
    if not isinstance(v, (int, float)) or isinstance(v, bool):
        return False
    try:
        return math.isfinite(v)
    except OverflowError:
        return False


def _no_constant(name: str) -> Any:
    """NaN and Infinity are not JSON; Node's parser refuses them, so this one does too."""
    raise ValueError(f"not JSON: {name}")


def _cutoffs(raw: Any, name: str) -> dict[str, float]:
    """A map of key to cutoff, every cutoff a finite number, or a ValueError: never a partial map."""
    if not isinstance(raw, dict):
        raise ValueError(f"revocations: {name} is not a map")
    out: dict[str, float] = {}
    for k, v in raw.items():
        if not _finite(v):
            raise ValueError(f"revocations: a cutoff in {name} is not a number")
        out[k] = float(v)
    return out


def _failure_reason(err: BaseException) -> str:
    """A failed fetch in a few words: ``HTTP 403 domain_unverified``, ``ConnectError: …``."""
    if isinstance(err, httpx.HTTPStatusError):
        code = ""
        try:
            body = err.response.json()
            if isinstance(body, dict):
                code = str(body.get("error") or body.get("reason") or "")
        except ValueError:
            pass
        return f"HTTP {err.response.status_code}" + (f" {code}" if code else "")
    if isinstance(err, InvalidSession):
        return err.reason
    return f"{type(err).__name__}: {err}"


@dataclass(frozen=True)
class WarmPart:
    """
    One thing :func:`warm_session` keeps warm. ``state`` is ``"fetched"`` (read
    just now), ``"kept"`` (the copy in memory is still fresh) or ``"failed"`` (it
    could not be read; ``reason`` says why, and an older copy may still answer).
    """

    state: str
    reason: Optional[str] = None


@dataclass(frozen=True)
class WarmResult:
    """What :func:`warm_session` did: the key set, the sign-in rule and each audience's list."""

    keys: WarmPart
    policy: Optional[WarmPart] = None
    lists: dict[str, WarmPart] = field(default_factory=dict)

    def failures(self) -> list[str]:
        """Each part that failed, as ``"<part>: <reason>"``; empty when all is well."""
        parts = [("key set", self.keys)]
        if self.policy is not None:
            parts.append(("sign-in rule", self.policy))
        parts += [(f"list for {aud}", part) for aud, part in self.lists.items()]
        return [f"{name}: {part.reason}" for name, part in parts if part.state == "failed"]

    @property
    def ok(self) -> bool:
        return not self.failures()


_FETCHED = WarmPart("fetched")
_KEPT = WarmPart("kept")


# Every cache here guards itself with a lock. A process that forks while a
# thread holds one hands the child a lock nothing will release, so the child
# gets fresh locks.
_LOCKED: "weakref.WeakSet[Any]" = weakref.WeakSet()


def _new_locks_after_fork() -> None:
    for obj in list(_LOCKED):
        obj._new_locks()


if hasattr(os, "register_at_fork"):
    os.register_at_fork(after_in_child=_new_locks_after_fork)


class _KeySet:
    """A fetched JWKS, cached for an hour and kept through a failed refresh for six."""

    def __init__(self, url: str):
        self.url = url
        self._keys: dict[str, Ed25519PublicKey] = {}
        self._retired: dict[str, float] = {}
        self._fetched_at: Optional[float] = None
        self._fetched_wall = float("-inf")
        self._forced_at = self._forced_wall = float("-inf")
        self._failed_at = self._failed_wall = float("-inf")
        self._error: Optional[str] = None
        self._new_locks()
        _LOCKED.add(self)

    def _new_locks(self) -> None:
        self._lock = threading.Lock()

    def _fetch(self) -> None:
        try:
            r = httpx.get(self.url, headers={"Accept": "application/json"}, timeout=10.0)
            r.raise_for_status()
            doc = r.json()
            keys = _import_jwks(doc)
            # No key this verifier can use is a misdeploy at the host, not a reason to refuse every token.
            if not keys:
                raise ValueError("JWKS has no Ed25519 key")
            self._keys = keys
            self._retired = _retired_at(doc)
            self._fetched_at, self._fetched_wall = _clock(), time.time()
            self._error = None
        except (httpx.HTTPError, ValueError) as err:
            self._failed_at, self._failed_wall = _clock(), time.time()
            self._error = _failure_reason(err)
            # Stale on error: a key set seen before keeps working through an outage, for a while.
            if not self._keys or self._held() >= _JWKS_MAX_STALE_SECONDS:
                raise

    def _held(self) -> float:
        """How long the copy has been held; forever when there is none."""
        return float("inf") if self._fetched_at is None else _since(self._fetched_at, self._fetched_wall)

    def _refresh(self) -> None:
        """Fetch once the copy is an hour old; while fetches fail, try again at most every ten seconds."""
        if self._held() < _JWKS_TTL_SECONDS:
            return
        if _since(self._failed_at, self._failed_wall) >= _JWKS_RETRY_SECONDS:
            self._fetch()
        elif not self._keys or self._held() >= _JWKS_MAX_STALE_SECONDS:
            raise ValueError("key set unavailable")

    def warm(self) -> WarmPart:
        with self._lock:
            before = self._fetched_at
            try:
                self._refresh()
            except (httpx.HTTPError, ValueError) as err:
                return WarmPart("failed", self._error or _failure_reason(err))
            if self._fetched_at != before:
                return _FETCHED
            return WarmPart("failed", self._error) if self._error else _KEPT

    def retired_at(self, kid: str) -> Optional[float]:
        return self._retired.get(kid)

    def get(self, kid: str) -> Optional[Ed25519PublicKey]:
        with self._lock:
            self._refresh()
            key = self._keys.get(kid)
            # A key that rotated in since the last fetch: refetch, at most once a minute.
            if key is None and _since(self._forced_at, self._forced_wall) >= _FORCED_REFRESH_MIN_SECONDS:
                self._forced_at, self._forced_wall = _clock(), time.time()
                self._fetch()
                key = self._keys.get(kid)
            # A key may have rotated in while the set can't be fetched: that is an
            # outage, not a token the set does not know.
            if key is None and self._error is not None:
                raise ValueError(f"key set unavailable: {self._error}")
            return key


_session_keys = _KeySet(SESSION_JWKS_URL)
_webhook_keys = _KeySet(WEBHOOK_JWKS_URL)
#: Key sets of issuers other than ochk.io (a test stack's auth host), by issuer.
_issuer_keys: dict[str, _KeySet] = {}
_OCTET = "(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])"
_LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
# A name's last label starts with a letter, so a URL parser never reads it as an IPv4 address.
_HOST = rf"\[::1\]|(?:{_OCTET}\.){{3}}{_OCTET}|(?:{_LABEL}\.)*[a-z](?:[a-z0-9-]{{0,61}}[a-z0-9])?"
_ORIGIN = re.compile(rf"(https?)://({_HOST})(?::([1-9][0-9]{{0,4}}))?")
_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "[::1]"})
_ORIGIN_RULE = "one origin with no path: https, or http on localhost, 127.0.0.1 or [::1]"


def _parse_origin(value: object) -> Optional[str]:
    """An issuer, or where me.ochk.io is, as one origin, ``scheme://host[:port]`` in lower case,
    or None: https, or http on localhost, 127.0.0.1 or [::1] only. One trailing slash is dropped;
    a path, a query, a fragment, a user name, the scheme's own port, space or any character
    outside printable ASCII is refused. auth-core's ``parseIssuerOrigin`` takes the same set
    (``auth-core/test-vectors/issuer-origin.json``)."""
    origin = ""
    if isinstance(value, str) and all("!" <= c <= "~" for c in value):
        origin = value[:-1].lower() if value.endswith("/") else value.lower()
    m = _ORIGIN.fullmatch(origin)
    if m is None or (m[1] == "http" and m[2] not in _LOCAL_HOSTS) or (
        m[3] is not None and (int(m[3]) > 65535 or m[3] == ("443" if m[1] == "https" else "80"))
    ):
        return None
    return origin


def _issuer_origin(issuer: object, name: str = "issuer") -> str:
    """``issuer`` as one origin (:func:`_parse_origin`), or ValueError naming ``name``."""
    origin = _parse_origin(issuer)
    if origin is None:
        raise ValueError(f"{name} must be {_ORIGIN_RULE}; got {issuer!r}")
    return origin


def _issuer_url(issuer: str) -> str:
    """Where an issuer's key set is: ``<issuer>/.well-known/jwks.json``."""
    return _issuer_origin(issuer) + "/.well-known/jwks.json"


def _keys_for(issuer: str) -> _KeySet:
    """The key set that signs ``issuer``'s tokens, as auth-core fetches it."""
    url = _issuer_url(issuer)
    if url == SESSION_JWKS_URL:
        return _session_keys
    keys = _issuer_keys.get(url)
    if keys is None:
        keys = _issuer_keys.setdefault(url, _KeySet(url))
    return keys


def _b64url(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _retired_at(doc: Any) -> dict[str, float]:
    """kid → ``retired_at`` for keys published as retired; 0 when it can't be read."""
    out: dict[str, float] = {}
    for k in doc.get("keys", []) if isinstance(doc, dict) else []:
        if isinstance(k, dict) and isinstance(k.get("kid"), str) and k.get("status") == "retired":
            at = k.get("retired_at")
            out[k["kid"]] = at if isinstance(at, (int, float)) and not isinstance(at, bool) else 0
    return out


#: The longest any token ochk.io signs is valid, ``exp - iat``: a session's 30 days.
TOKEN_MAX_LIFETIME_SEC = 30 * 24 * 60 * 60


def retired_key_vouches(claims: Mapping[str, Any], retired_at: float) -> bool:
    """Does a key retired at ``retired_at`` (unix seconds) still vouch for a token with these claims?

    Only for one it signed before it retired, valid for no longer than
    ochk.io lets any token live. ``iat`` and ``exp`` are both the signer's own
    word, so the lifetime bound is what ends a retired key's tokens: none
    outlives ``retired_at + TOKEN_MAX_LIFETIME_SEC``. auth-core's
    ``retiredKeyVouches``, held to ``auth-core/test-vectors/retired-key.json``.
    """
    iat: Any = claims.get("iat")
    exp: Any = claims.get("exp")
    if not _finite(iat) or not _finite(exp):
        return False
    lifetime = exp - iat
    return bool(iat < retired_at and 0 < lifetime <= TOKEN_MAX_LIFETIME_SEC)


def _import_jwks(doc: Any) -> dict[str, Ed25519PublicKey]:
    if not isinstance(doc, dict) or not isinstance(doc.get("keys"), list):
        raise ValueError("JWKS did not return {keys: [...]}")
    keys: dict[str, Ed25519PublicKey] = {}
    for k in doc["keys"]:
        if not isinstance(k, dict) or not isinstance(k.get("kid"), str):
            continue
        if k.get("kty") != "OKP" or k.get("crv") != "Ed25519" or not isinstance(k.get("x"), str):
            continue
        try:
            keys[k["kid"]] = Ed25519PublicKey.from_public_bytes(_b64url(k["x"]))
        except (ValueError, binascii.Error):
            continue
    return keys


# ─── revocation handles ──────────────────────────────────────────────────

REVOCATIONS_URL = "https://me.ochk.io/api/integrator/revocations"
_REVOCATIONS_TTL_SECONDS = 60
_REVOCATIONS_MAX_STALE_SECONDS = 600
_REVOCATIONS_SKEW_SECONDS = 60
_REVOCATIONS_RETRY_SECONDS = 10
_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
_log = logging.getLogger("orangecheck")


def revocation_key(kind: str, value: str) -> str:
    """The revocation store's key for a token (``"jti"``) or an account (``"sub"``), as auth-core derives it."""
    digest = hashlib.sha256(f"ocrev1:{kind}:{value}".encode("utf-8")).digest()[:16]
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


class _AudienceList:
    """me.ochk.io's ended handles for one audience, fetched at most once a minute."""

    def __init__(self, owner: "RevocationList", aud: str):
        self._owner = owner
        self._path = (
            "/api/integrator/revocations?project_key="
            + quote(owner._project_key, safe="-_.!~*'()")
            + "&aud="
            + quote(aud, safe="-_.!~*'()")
        )
        self._handles: dict[str, float] = {}
        # An account's ended tokens folded at this audience: it ends a token by its sub, never a handle's session.
        self._accounts: dict[str, float] = {}
        self._tokens: frozenset[str] = frozenset()
        self._at: Optional[float] = None
        # How old the list already was when fetched, by the wall clock.
        self._age_at_fetch = float("inf")
        self._fetched_at: Optional[float] = None
        self._fetched_wall = float("-inf")
        self._failed_at = self._failed_wall = float("-inf")
        self._error: Optional[str] = None
        self._new_locks()
        _LOCKED.add(self)

    def _new_locks(self) -> None:
        self._lock = threading.Lock()

    def _fetch(self) -> None:
        try:
            r = httpx.get(
                self._owner._base + self._path,
                headers={
                    "Accept": "application/json",
                    "X-OC-Signature": sign_event(self._owner._secret, f"GET {self._path}"),
                },
                timeout=3.0,
            )
            r.raise_for_status()
            doc = json.loads(r.content, parse_constant=_no_constant)
            # The shape auth-core's parseFeed takes, and nothing looser. Anything
            # it cannot read in full is a failed read, never "nothing ended".
            if (
                not isinstance(doc, dict)
                or not _finite(doc.get("v"))
                or doc.get("v") != 1
                or not isinstance(doc.get("tokens"), list)
            ):
                raise ValueError("revocations: unexpected body")
            if not all(isinstance(t, str) for t in doc["tokens"]):
                raise ValueError("revocations: a token key is not a string")
            accounts = _cutoffs(doc.get("accounts"), "accounts")
            self._handles = _cutoffs(doc.get("handles"), "handles")
            self._accounts = accounts
            self._tokens = frozenset(doc["tokens"])
            at: Any = doc.get("at")
            self._at = float(at) if _finite(at) else None
            self._age_at_fetch = float("inf") if self._at is None else time.time() - self._at
            self._fetched_at, self._fetched_wall = _clock(), time.time()
            self._error = None
        except (httpx.HTTPError, ValueError) as err:
            # Keep the last copy; try again after a short wait.
            self._failed_at, self._failed_wall = _clock(), time.time()
            self._error = _failure_reason(err)
            self._owner._warn_once(err)

    def _refresh(self) -> None:
        fresh = self._fetched_at is not None and _since(self._fetched_at, self._fetched_wall) < _REVOCATIONS_TTL_SECONDS
        if not fresh and _since(self._failed_at, self._failed_wall) >= _REVOCATIONS_RETRY_SECONDS:
            self._fetch()

    def _cannot_vouch(self) -> Optional[str]:
        """Why the copy held can't say a session is live, or None when it can."""
        if self._fetched_at is None:
            return self._error or "no list read yet"
        wall = time.time()
        # Dated ahead of this clock: judged on each call, so it ends once the clock catches up.
        if self._at is None or self._at > wall + _REVOCATIONS_SKEW_SECONDS:
            return "the list's own time is missing or ahead of this clock"
        # The list's age is its own: its age when fetched grown on the monotonic clock,
        # or read against the wall clock now, whichever is longer. An old copy served
        # fresh is still old; neither a clock set back nor a pause makes it younger.
        age = max(self._age_at_fetch + (_clock() - self._fetched_at), wall - self._at)
        if age > _REVOCATIONS_MAX_STALE_SECONDS:
            return "the list is older than ten minutes by its own clock"
        return None

    def warm(self) -> WarmPart:
        with self._lock:
            before = self._fetched_at
            self._refresh()
            problem = self._error or self._cannot_vouch()
            if problem:
                return WarmPart("failed", problem)
            return _FETCHED if self._fetched_at != before else _KEPT

    def status(self, rh: str, iat: Optional[float], jti: Optional[str] = None, sub: Optional[str] = None) -> str:
        with self._lock:
            self._refresh()
            if self._fetched_at is None:
                return "unverified"
            # A token known to be ended stays ended, however old the copy.
            if isinstance(jti, str) and revocation_key("jti", jti) in self._tokens:
                return "revoked"
            if isinstance(sub, str):
                folded = self._accounts.get(revocation_key("sub", sub))
                if folded is not None and not (iat is not None and iat >= folded):
                    return "revoked"
            cutoff = self._handles.get(rh)
            if cutoff is not None and not (iat is not None and iat >= cutoff):
                return "revoked"
            return "unverified" if self._cannot_vouch() else "live"


class RevocationList:
    """
    Sessions the person ended everywhere (sign out everywhere, a passkey removed,
    an account deleted), as ``@orangecheck/auth-core``'s ``integratorRevocationCheck``
    sees them. A sign-in token carries ``rh``, its revocation handle for its own
    audience; this looks it up in me.ochk.io's list of ended handles for that
    audience, fetched at most once a minute per audience with a request signed by
    your project secret over method, path and audience. Make one per process and
    pass it to :func:`verify_session`.

    ``status(rh, aud, iat)`` is ``"revoked"``, ``"live"``, or ``"unverified"`` when
    no list younger than ten minutes (by its own ``at``) could be read: then reads
    may go on, but a write should not. A token without ``rh`` is ``"live"``: it is
    checked by its signature alone. A handle that is not a non-empty string, or
    comes without one string ``aud``, is ``"revoked"``: no list can end it.
    """

    def __init__(self, project_key: str, signing_secret: str, *, url: str = REVOCATIONS_URL):
        # An empty key or secret signs requests me.ochk.io refuses, so every write
        # would be refused for as long as the process runs. Say so here instead.
        for name, value in (("project_key", project_key), ("signing_secret", signing_secret)):
            if not isinstance(value, str) or not js_strip(value):
                raise ValueError(f"RevocationList: {name} must be one non-empty string")
        self._project_key = project_key
        self._secret = signing_secret
        path = "/api/integrator/revocations"
        base = url[: -len(path)] if isinstance(url, str) and url.endswith(path) else url
        try:
            # Where me.ochk.io is, as me_origin is: the requests signed with the secret go there.
            self._base = _issuer_origin(base, "its origin")
        except ValueError as err:
            raise ValueError(f"RevocationList: url must be <origin>{path}, {err}") from err
        self._lists: dict[str, _AudienceList] = {}
        self._warned = False
        self._new_locks()
        _LOCKED.add(self)

    def _new_locks(self) -> None:
        self._lists_lock = threading.Lock()

    def _warn_once(self, err: Exception) -> None:
        if self._warned:
            return
        self._warned = True
        _log.warning("orangecheck: the revocation list could not be read (%s); reads go on, writes are refused until it can", err)

    def _list(self, aud: str) -> _AudienceList:
        with self._lists_lock:
            lst = self._lists.get(aud)
            if lst is None:
                lst = self._lists[aud] = _AudienceList(self, aud)
            return lst

    def status(
        self, rh: Optional[str], aud: Optional[str], iat: Optional[float], jti: Optional[str] = None
    ) -> str:
        if rh is None:
            return "live"
        return self._status(rh, aud, iat, jti)

    def status_for(self, claims: Mapping[str, Any]) -> str:
        """
        ``status`` for a token's claims, as ``integratorRevocationCheck`` reads them: a
        token with no ``rh`` key is ``"live"``, and ``"rh": null`` is a handle that is
        not a string, so ``"revoked"``. :func:`verify_session` uses this. A token is
        also ended by its account's cutoff in the list's ``accounts`` (its ended
        tokens at this audience, folded), read against its ``sub``; ``status``, which
        takes no ``sub``, never applies it to a session you started from a token.
        """
        if "rh" not in claims:
            return "live"
        return self._status(claims["rh"], claims.get("aud"), claims.get("iat"), claims.get("jti"), claims.get("sub"))

    def _status(self, rh: Any, aud: Any, iat: Optional[float], jti: Any = None, sub: Any = None) -> str:
        if not isinstance(rh, str) or not rh or not isinstance(aud, str) or not aud:
            return "revoked"
        return self._list(aud).status(rh, iat, jti, sub)


# ─── who may sign in (coin backing) ──────────────────────────────────────

#: Where someone turned away for want of backing can back their account.
BACK_ACCOUNT_URL = "https://ochk.app/me/account#backing"
_POLICY_TTL_SECONDS = 60
_POLICY_RETRY_SECONDS = 10
#: How long the last requirement read stands while it can't be read again.
_POLICY_MAX_STALE_SECONDS = 600
_NULLIFIER = re.compile(r"[0-9a-f]{64}")
_BOND_NEED_KEYS = ("min_sats", "min_days", "max_age_secs")
_MAX_SAFE_INTEGER = 2**53 - 1


def _floor(v: Any) -> Optional[int]:
    """``v`` as a floor: a whole number of 0 to 2^53 - 1, as auth-core's ``readBondNeed`` takes one, else None.
    An integral float counts, as it does in JavaScript; a bool, a string, NaN or 29.9 does not."""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    if isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= _MAX_SAFE_INTEGER:
        return v
    return None


class BondRequired(InvalidSession):
    """The account is not backed enough to sign in here. ``need``, ``have`` and ``back_url`` say why and where to fix it."""

    def __init__(self, need: dict[str, int], have: Optional[dict[str, int]]):
        super().__init__("bond_required", "session token refused: the account is not backed enough to sign in here")
        self.need = need
        self.have = have
        self.back_url = BACK_ACCOUNT_URL


def read_bond_claim(claims: Union[Session, Mapping[str, Any]]) -> Optional[dict[str, Any]]:
    """The token's coin backing claim (``oc_bond``) when well-formed, else None. As auth-core's ``readBondClaim``."""
    b = claims.oc_bond if isinstance(claims, Session) else claims.get("oc_bond")
    if not isinstance(b, dict) or not _finite(b.get("v")) or b.get("v") != 1:
        return None
    for k in ("sats_floor", "days_floor", "height", "checked_at"):
        n: Any = b.get(k)
        if not _finite(n) or n < 0:
            return None
    if not isinstance(b.get("nullifier"), str) or not _NULLIFIER.fullmatch(b["nullifier"]):
        return None
    return b


def bond_meets(
    claims: Union[Session, Mapping[str, Any]],
    *,
    min_sats: int = 0,
    min_days: int = 0,
    max_age_secs: Optional[int] = None,
) -> bool:
    """
    True when a coin backs the account with floors reaching ``min_sats`` and
    ``min_days``, checked by the issuer within ``max_age_secs`` (default: any
    age). As auth-core's ``bondMeets``: compare against the floor ladder, so
    ``min_sats=50000`` is met by a ``sats_floor`` of 100000, not 10000.
    """
    floors = (_floor(min_sats), _floor(min_days))
    if None in floors or (max_age_secs is not None and _floor(max_age_secs) is None):
        return False
    b = read_bond_claim(claims)
    if b is None:
        return False
    if b["sats_floor"] < min_sats or b["days_floor"] < min_days:
        return False
    if max_age_secs is not None:
        age = math.floor(time.time()) - b["checked_at"]
        if age < 0 or age > max_age_secs:
            return False
    return True


class SignInPolicy:
    """
    Your project's "who can sign in" requirement, set on ochk.app, read from
    me.ochk.io (``/api/integrator/<key>/sign-in``) and held a minute, as
    me-client's ``withOcAuth({ projectKey })`` reads it. Pass it to
    :func:`verify_session`. While it can't be read, or the answer does not say
    it, the last one read stands for ten minutes; with none read in that time,
    sign-in is refused (reason ``bond_policy_unavailable``) rather than let
    through unchecked. A key that names no project is refused with reason
    ``unknown_project_key``. ``me_origin`` is one origin with no path, as an
    issuer is; anything else raises ValueError here, before any request.
    """

    def __init__(self, project_key: str, *, me_origin: str = "https://me.ochk.io"):
        origin = _issuer_origin(me_origin, "me_origin")
        self._url = origin + "/api/integrator/" + quote(project_key, safe="") + "/sign-in"
        self._need: Optional[dict[str, int]] = None
        self._read_at: Optional[float] = None
        self._read_wall = float("-inf")
        self._failed_at = self._failed_wall = float("-inf")
        self._unknown_at = self._unknown_wall = float("-inf")
        self._error: Optional[str] = None
        self._new_locks()
        _LOCKED.add(self)

    def _new_locks(self) -> None:
        self._lock = threading.Lock()

    def requirement(self) -> Optional[dict[str, int]]:
        """``{"min_sats", "min_days"}``, or None for no requirement. Raises :class:`InvalidSession` as described above."""
        with self._lock:
            return self._requirement()

    def _requirement(self) -> Optional[dict[str, int]]:
        if _since(self._unknown_at, self._unknown_wall) < _POLICY_TTL_SECONDS:
            raise InvalidSession("unknown_project_key")
        if self._read_at is not None and _since(self._read_at, self._read_wall) < _POLICY_TTL_SECONDS:
            return self._need
        if _since(self._failed_at, self._failed_wall) < _POLICY_RETRY_SECONDS:
            return self._stand_in()
        try:
            r = httpx.get(self._url, headers={"Accept": "application/json"}, timeout=4.0)
            if r.status_code == 404:
                self._unknown_at, self._unknown_wall = _clock(), time.time()
                raise InvalidSession("unknown_project_key")
            r.raise_for_status()
            self._need = _read_requirement(r.json())
            self._read_at, self._read_wall = _clock(), time.time()
            self._error = None
            return self._need
        except (httpx.HTTPError, ValueError) as err:
            # The wait counts from the failure, not from when the read began.
            self._failed_at, self._failed_wall = _clock(), time.time()
            self._error = _failure_reason(err)
            return self._stand_in()

    def _warm(self) -> WarmPart:
        with self._lock:
            before = self._read_at
            try:
                self._requirement()
            except InvalidSession as err:
                return WarmPart("failed", self._error if err.reason == "bond_policy_unavailable" and self._error else err.reason)
            if self._read_at != before:
                return _FETCHED
            return WarmPart("failed", self._error) if self._error else _KEPT

    def _stand_in(self) -> Optional[dict[str, int]]:
        if self._read_at is None or _since(self._read_at, self._read_wall) >= _POLICY_MAX_STALE_SECONDS:
            raise InvalidSession("bond_policy_unavailable")
        return self._need


def _read_requirement(doc: Any) -> Optional[dict[str, int]]:
    """The rule in me.ochk.io's answer, ``None`` for none; ValueError when the answer does not say it."""
    if not isinstance(doc, dict) or doc.get("ok") is not True or "require_bond" not in doc:
        raise ValueError("sign-in: unexpected body")
    req = doc["require_bond"]
    if req is None:
        return None
    floors: list[Any] = [req.get(k) for k in ("min_sats", "min_days")] if isinstance(req, dict) else []
    if len(floors) != 2 or not all(isinstance(n, int) and not isinstance(n, bool) and n >= 0 for n in floors):
        raise ValueError("sign-in: unexpected body")
    return {"min_sats": floors[0], "min_days": floors[1]}


def _need_from(require_bond: Any) -> dict[str, int]:
    """``require_bond`` as a floor. TypeError unless it is a mapping of ``min_sats``, ``min_days`` and
    ``max_age_secs`` only, each left out or a whole number of 0 or more: a misspelt key or a bad value
    must not read as no floor."""
    if not isinstance(require_bond, Mapping):
        raise TypeError("require_bond must be a mapping of min_sats, min_days and max_age_secs")
    extra = sorted(str(k) for k in require_bond if k not in _BOND_NEED_KEYS)
    if extra:
        raise TypeError(f"require_bond: unknown key {', '.join(extra)}; it reads only {', '.join(_BOND_NEED_KEYS)}")
    need = {"min_sats": 0, "min_days": 0}
    for key in _BOND_NEED_KEYS:
        if key in require_bond:
            value = _floor(require_bond[key])
            if value is None:
                raise TypeError(f"require_bond.{key} must be a whole number of 0 or more, got {require_bond[key]!r}")
            need[key] = value
    return need


def _apply_rule(
    claims: Union[Session, Mapping[str, Any]],
    require_bond: Optional[Mapping[str, Any]],
    policy: Optional[SignInPolicy],
) -> None:
    """Raise :class:`BondRequired` when the account is not backed enough. An explicit requirement wins over the project's."""
    need = _need_from(require_bond) if require_bond is not None else (policy.requirement() if policy else None)
    if need is not None and not bond_meets(
        claims,
        min_sats=need.get("min_sats", 0),
        min_days=need.get("min_days", 0),
        max_age_secs=need.get("max_age_secs"),
    ):
        backing = read_bond_claim(claims)
        floors = (
            {"sats_floor": int(backing["sats_floor"]), "days_floor": int(backing["days_floor"])} if backing else None
        )
        raise BondRequired(need, floors)


_policies: dict[tuple[str, str], SignInPolicy] = {}

# Each Session verify_session returned, so check_sign_in_rule takes nothing else:
# claims anyone built could carry any did and any backing.
_verified: "weakref.WeakValueDictionary[int, Session]" = weakref.WeakValueDictionary()


def _policy_for(project_key: str, me_origin: str) -> SignInPolicy:
    """One :class:`SignInPolicy` per project, so its minute holds from call to call."""
    policy = _policies.get((me_origin, project_key))
    if policy is None:
        policy = _policies.setdefault((me_origin, project_key), SignInPolicy(project_key, me_origin=me_origin))
    return policy


# ─── sign-in tokens ──────────────────────────────────────────────────────


def warm_session(
    audience: Union[str, list[str]],
    *,
    revocations: Optional[RevocationList] = None,
    policy: Optional[SignInPolicy] = None,
    issuer: str = SESSION_ISSUER,
    jwks: Optional[Mapping[str, Any]] = None,
) -> WarmResult:
    """
    Fetch now what :func:`verify_session` with the same arguments would otherwise
    fetch inside a request: the issuer's key set (ochk.io's by default), your
    project's sign-in requirement and the revocation list for each audience, each
    only when its copy is due. With ``jwks`` given, no key set is fetched and
    ``keys`` reads ``"kept"``. Call it at startup and then every ten seconds from a
    background thread, in each process. It never raises: it returns a
    :class:`WarmResult` saying what it fetched, kept or failed to read, and why
    (``result.ok``, ``result.failures()``).
    """

    # A warming loop must outlive anything one of these meets.
    def part(warm: Any) -> WarmPart:
        try:
            out = warm()
            return out if isinstance(out, WarmPart) else WarmPart("failed", "no answer")
        except Exception as err:
            return WarmPart("failed", _failure_reason(err))

    lists: dict[str, WarmPart] = {}
    if revocations is not None:
        for aud in [audience] if isinstance(audience, str) else audience:
            if isinstance(aud, str) and aud:
                lists[aud] = part(lambda aud=aud: revocations._list(aud).warm())
    return WarmResult(
        keys=_KEPT if jwks is not None else part(lambda: _keys_for(issuer).warm()),
        policy=part(policy._warm) if policy is not None else None,
        lists=lists,
    )


def verify_session(
    token: str,
    audience: Union[str, list[str]],
    *,
    jwks: Optional[Mapping[str, Any]] = None,
    issuer: str = SESSION_ISSUER,
    leeway: int = 0,
    revocations: Optional[RevocationList] = None,
    method: Optional[str] = None,
    require_bond: Optional[Mapping[str, Any]] = None,
    policy: Optional[SignInPolicy] = None,
    require_handle: bool = True,
) -> Session:
    """
    Verify a token from the ochk.app sign-in popup and return who signed in.

    ``audience`` is the origin of the page that opened the popup, exactly
    (``https://your-site.example``, or ``http://localhost:5173`` while you
    develop). A token issued to any other origin, or a family token with no
    ``aud`` at all, is refused. The key set is fetched from
    ``<issuer>/.well-known/jwks.json`` (``https://ochk.io``'s by default) and
    cached for an hour. The issuer is one origin with no path: https, or http
    on localhost, 127.0.0.1 or [::1]; anything else raises ValueError before
    the token is read. Pass ``jwks`` to verify offline, and it wins over the
    fetch.

    Raises :class:`InvalidSession` on any failure. The token proves who signed
    in until it expires (up to 30 days). Pass ``revocations`` (a
    :class:`RevocationList`) to refuse one the person ended everywhere with
    :class:`SessionEnded`. Pass the request's ``method`` too: while the list
    can't be read, a read goes on and anything else is refused with reason
    ``revocations_unavailable``; with no method, a request counts as a write.

    A token with no ``rh``, its handle on your project's list of ended
    sessions, is refused with reason ``no_session_handle``: sign out
    everywhere could not end it. Every token from the sign-in popup carries
    one. ``require_handle=False`` accepts one minted some other way, and then
    sign out everywhere does not end it.
    """
    if not isinstance(require_handle, bool):
        raise TypeError("require_handle must be True or False")
    if require_bond is not None:
        _need_from(require_bond)
    if jwks is None:
        # A mistake in the call: answering malformed or issuer would sign out every user.
        try:
            _issuer_origin(issuer)
        except ValueError as err:
            raise ValueError(f"{err}; pass jwks= to verify offline") from err
    parts = token.split(".") if isinstance(token, str) else []
    if len(parts) != 3:
        raise InvalidSession("malformed")
    try:
        header = json.loads(_b64url(parts[0]))
        payload = json.loads(_b64url(parts[1]))
        signature = _b64url(parts[2])
    except (ValueError, binascii.Error) as err:
        raise InvalidSession("malformed") from err
    if not isinstance(header, dict) or not isinstance(payload, dict):
        raise InvalidSession("malformed")
    if header.get("alg") != "EdDSA":
        raise InvalidSession("algorithm")
    if "crit" in header:
        raise InvalidSession("malformed")
    kid = header.get("kid")
    if not isinstance(kid, str) or not kid:
        raise InvalidSession("malformed")

    if jwks is not None:
        try:
            key = _import_jwks(dict(jwks)).get(kid)
        except ValueError as err:
            raise InvalidSession("unknown_key") from err
        retired_at = _retired_at(dict(jwks)).get(kid)
    else:
        keys = _keys_for(issuer)
        try:
            key = keys.get(kid)
        except (httpx.HTTPError, ValueError) as err:
            raise InvalidSession("key_set_unavailable") from err
        retired_at = keys.retired_at(kid)
    if key is None:
        raise InvalidSession("unknown_key")
    try:
        key.verify(signature, f"{parts[0]}.{parts[1]}".encode("ascii"))
    except InvalidSignature as err:
        raise InvalidSession("signature") from err

    # The claim names the issuer as given, without its trailing slash, or as its origin.
    iss = payload.get("iss")
    if not isinstance(iss, str) or iss not in (issuer, issuer.rstrip("/"), _parse_origin(issuer)):
        raise InvalidSession("issuer")
    now = time.time()
    exp = payload.get("exp")
    if not isinstance(exp, (int, float)) or isinstance(exp, bool):
        raise InvalidSession("claims")
    if exp <= now - leeway:
        raise InvalidSession("expired")
    nbf = payload.get("nbf")
    if nbf is not None and (not isinstance(nbf, (int, float)) or nbf > now + leeway):
        raise InvalidSession("not_yet_valid")
    iat = payload.get("iat")
    if iat is not None and not isinstance(iat, (int, float)):
        raise InvalidSession("claims")
    # A retired key vouches only for what it signed before it retired, for at most a token's lifetime.
    if retired_at is not None and not retired_key_vouches(payload, retired_at):
        raise InvalidSession("retired_key")
    for claim in ("sub", "did_oc", "jti"):
        if not isinstance(payload.get(claim), str) or not payload[claim]:
            raise InvalidSession("claims")

    aud = payload.get("aud")
    have = aud if isinstance(aud, list) else ([] if aud is None else [aud])
    want = [audience] if isinstance(audience, str) else list(audience)
    if not any(isinstance(a, str) and a in want for a in have):
        raise InvalidSession("audience")
    rh = payload.get("rh")
    if require_handle and not (isinstance(rh, str) and rh):
        raise InvalidSession("no_session_handle")
    # A handle is kept on one audience's list, so a token carrying one names
    # one audience, as a string; with no handle the token is checked as before.
    if "rh" in payload:
        if not (isinstance(rh, str) and rh):
            raise InvalidSession("claims")
        if not isinstance(aud, str):
            raise InvalidSession("audience")

    if revocations is not None:
        state = revocations.status_for(payload)
        if state == "revoked":
            raise SessionEnded()
        if state == "unverified" and (method or "").upper() not in _SAFE_METHODS:
            raise InvalidSession("revocations_unavailable")

    _apply_rule(payload, require_bond, policy)

    bond = payload.get("oc_bond")
    session = Session(
        sub=payload["sub"],
        did_oc=payload["did_oc"],
        jti=payload["jti"],
        aud=list(aud) if isinstance(aud, list) else str(aud),
        iat=int(iat) if iat is not None else None,
        exp=int(exp),
        oc_bond=bond if isinstance(bond, dict) else None,
        claims=payload,
        rh=rh if isinstance(rh, str) else None,
        merged_rh=merged_handles(payload),
    )
    _verified[id(session)] = session
    return session


# ─── after an account merge ──────────────────────────────────────────────

#: At most this many handles ride one token; a longer claim is not read.
_MERGED_HANDLES_MAX = 16


def merged_handles(session: Union["Session", Mapping[str, Any]]) -> tuple[str, ...]:
    """
    The merged handles on a verified session (or its claims), as
    ``@orangecheck/me-client``'s ``mergedHandles`` reads them: a claim that is not
    a list of at most 16 non-empty strings reads as none.
    """
    raw = session.get("merged_rh") if isinstance(session, Mapping) else session.claims.get("merged_rh")
    if not isinstance(raw, list) or len(raw) > _MERGED_HANDLES_MAX:
        return ()
    if not all(isinstance(h, str) and h for h in raw):
        return ()
    return tuple(dict.fromkeys(raw))


@dataclass(frozen=True)
class MergedUserMatch:
    """Which of your users a merged account was: ``kind`` is ``"none"``, ``"one"`` or ``"conflict"``."""

    kind: str
    user: Optional[str] = None
    users: tuple[str, ...] = ()


def match_merged_user(
    session: Union["Session", Mapping[str, Any]], lookup: Callable[[str], Optional[str]]
) -> MergedUserMatch:
    """
    Which of your users this person was before a merge, as me-client's
    ``matchMergedUser``. Call it with a verified session whose ``did_oc`` you have
    no row for; ``lookup`` answers the user that stored a handle, or None.

    ``"none"``: create a user, as for anyone new. ``"one"``: attach this
    ``did_oc`` and ``rh`` to that user. ``"conflict"``: the handles name two of
    your users; pick neither, and log it.
    """
    users = {u for u in (lookup(h) for h in merged_handles(session)) if isinstance(u, str) and u}
    if not users:
        return MergedUserMatch("none")
    if len(users) == 1:
        return MergedUserMatch("one", user=next(iter(users)))
    return MergedUserMatch("conflict", users=tuple(sorted(users)))


#: Can't tell right now: the client should try again, never sign the person out.
_UNAVAILABLE = frozenset({"revocations_unavailable", "key_set_unavailable", "bond_policy_unavailable"})


@dataclass(frozen=True)
class SessionCheck:
    """
    One request's answer, as ``@orangecheck/me-client``'s ``withOcAuth`` (with
    ``required: true``) gives it. ``status`` is 200, with ``session``, when the
    person is signed in. Otherwise it is the HTTP status to answer, and ``body``
    the JSON to send:

    - 401 ``unauthenticated``: no token, one that does not verify, or one the
      person ended everywhere;
    - 401 ``no_session_handle``: a token sign out everywhere could not end;
    - 403 ``bond_required``: the account is not backed enough here, with
      ``need``, ``have`` and ``back_url``;
    - 503 ``revocations_unavailable`` (a write while the list of ended sessions
      can't be read), ``key_set_unavailable`` or ``bond_policy_unavailable``:
      can't tell right now, so the client tries again instead of signing out;
    - 500 ``unknown_project_key``: the :class:`SignInPolicy` names no project.
    """

    status: int
    session: Optional[Session] = None
    body: Optional[dict[str, Any]] = None

    @property
    def ok(self) -> bool:
        return self.status == 200


def check_oc_session(
    token: Optional[str],
    audience: Union[str, list[str]],
    *,
    jwks: Optional[Mapping[str, Any]] = None,
    issuer: str = SESSION_ISSUER,
    leeway: int = 0,
    revocations: Optional[RevocationList] = None,
    method: Optional[str] = None,
    require_bond: Optional[Mapping[str, Any]] = None,
    policy: Optional[SignInPolicy] = None,
    require_handle: bool = True,
) -> SessionCheck:
    """
    :func:`verify_session` as the HTTP answer for a request: a :class:`SessionCheck`
    with the status and body me-client's adapters send, held to the same vectors
    (``me-client/test-vectors/server-helpers.json``). ``token`` is the request's
    token, or None when it brought none. It takes ``verify_session``'s arguments
    and raises only on a mistake in the call itself.

        checked = check_oc_session(bearer, "https://your-site.example",
                                   revocations=revocations, method=request.method)
        if not checked.ok:
            return JSONResponse(checked.body, status_code=checked.status)
        session = checked.session
    """
    if not isinstance(require_handle, bool):
        raise TypeError("require_handle must be True or False")
    if require_bond is not None:
        _need_from(require_bond)
    if jwks is None:
        _issuer_url(issuer)
    if not isinstance(token, str) or not token:
        return SessionCheck(401, body={"ok": False, "reason": "unauthenticated"})
    try:
        session = verify_session(
            token,
            audience,
            jwks=jwks,
            issuer=issuer,
            leeway=leeway,
            revocations=revocations,
            method=method,
            require_bond=require_bond,
            policy=policy,
            require_handle=require_handle,
        )
    except InvalidSession as err:
        return _refused(err)
    return SessionCheck(200, session=session)


def _refused(err: InvalidSession) -> SessionCheck:
    if isinstance(err, BondRequired):
        return SessionCheck(
            403,
            body={
                "ok": False,
                "reason": "bond_required",
                "need": dict(err.need),
                "have": dict(err.have) if err.have is not None else None,
                "back_url": err.back_url,
            },
        )
    if err.reason in _UNAVAILABLE:
        return SessionCheck(503, body={"ok": False, "reason": err.reason})
    if err.reason == "unknown_project_key":
        return SessionCheck(500, body={"ok": False, "reason": err.reason})
    reason = "no_session_handle" if err.reason == "no_session_handle" else "unauthenticated"
    return SessionCheck(401, body={"ok": False, "reason": reason})


def check_sign_in_rule(
    session: Session,
    *,
    project_key: Optional[str] = None,
    me_origin: str = "https://me.ochk.io",
    policy: Optional[SignInPolicy] = None,
    require_bond: Optional[Mapping[str, Any]] = None,
) -> SessionCheck:
    """
    Your project's "who can sign in" rule for a session you verified yourself,
    as me-client's ``checkSignInRule``. For a site that verifies the token with
    :func:`verify_session` and then starts a session of its own, and still wants
    the rule set on ochk.app. ``session`` is the :class:`Session` that
    :func:`verify_session` or :func:`check_oc_session` returned, as is; claims
    as a dict, or a Session built any other way, raise TypeError. Apply the rule
    where your own session starts, while you hold the verified one.

    The rule is read and held as :class:`SignInPolicy` holds it: a minute, the
    last one read standing ten more while it can't be read, and then refused
    (503 ``bond_policy_unavailable``) rather than let through unchecked. The
    answer is a :class:`SessionCheck`: 200, 403 ``bond_required`` with
    ``need``, ``have`` and ``back_url``, 503, or 500 ``unknown_project_key``.
    Pass ``require_bond`` to set the floor yourself; it wins, and nothing is
    read. It raises only on a mistake in the call itself.

        checked = check_sign_in_rule(session, project_key=os.environ["OC_PROJECT_KEY"])
        if not checked.ok:
            return JSONResponse(checked.body, status_code=checked.status)
    """
    if not isinstance(session, Session) or _verified.get(id(session)) is not session:
        raise TypeError("check_sign_in_rule takes the Session verify_session returned, as is, not claims")
    if project_key is not None and policy is not None:
        raise TypeError("pass project_key or policy, not both")
    if project_key is not None and (not isinstance(project_key, str) or not project_key):
        raise TypeError("project_key must be your project's key")
    if project_key is None and policy is None and require_bond is None:
        raise TypeError("check_sign_in_rule needs project_key, policy or require_bond")
    if require_bond is not None:
        _need_from(require_bond)
    if project_key is not None:
        policy = _policy_for(project_key, me_origin)
    try:
        _apply_rule(session, require_bond, policy)
    except InvalidSession as err:
        return _refused(err)
    return SessionCheck(200, session=session)


# ─── billable events ─────────────────────────────────────────────────────


def sign_event(
    secret: str, body: Union[str, bytes], *, timestamp: Optional[int] = None
) -> str:
    """
    The ``X-OC-Signature`` header for a request to ``/api/integrator/event``.

    ``body`` must be the exact bytes you send; serialise once and send that
    string. The key is the signing secret's text as UTF-8 (it is not
    hex-decoded), and the MAC covers ``f"{t}.{body}"``. me.ochk.io refuses a
    timestamp more than 300 seconds behind its clock or 60 seconds ahead, and
    processes the same signed bytes once: sending them again returns the first
    event, whatever ``Idempotency-Key`` they carry.

        body = json.dumps({"project_key": key, "subtype": "account_creation",
                           "user_address": session.did_oc})
        httpx.post(url, content=body, headers={
            "Content-Type": "application/json",
            "X-OC-Signature": sign_event(secret, body),
        })
    """
    t = int(time.time()) if timestamp is None else int(timestamp)
    raw = body.encode("utf-8") if isinstance(body, str) else bytes(body)
    mac = hmac.new(secret.encode("utf-8"), f"{t}.".encode("ascii") + raw, hashlib.sha256)
    return f"t={t},v1={mac.hexdigest()}"


# ─── webhooks ────────────────────────────────────────────────────────────


def _header(headers: Mapping[str, Any], name: str) -> Optional[str]:
    want = name.lower()
    for k, v in headers.items():
        if isinstance(k, str) and k.lower() == want:
            return v if isinstance(v, str) else None
    return None


#: The oldest delivery accepted. me.ochk.io signs each send, retries included, as it sends it.
WEBHOOK_MAX_AGE_SECONDS = 24 * 60 * 60
_WEBHOOK_FUTURE_SKEW_SECONDS = 5 * 60
_ISO_TIME = re.compile(r"\A(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d{1,9})?Z\Z", re.ASCII)
_warned_no_project = False


def _warn_no_project_once() -> None:
    global _warned_no_project
    if _warned_no_project:
        return
    _warned_no_project = True
    warnings.warn(
        "verify_webhook was called without project, so it accepts a delivery signed for any "
        "project. Pass your project key; it is required from the next major version.",
        UserWarning,
        stacklevel=3,
    )


def _iso_time(value: Any) -> Optional[float]:
    """A UTC time as JavaScript's toISOString writes it, naming a second that exists, or None."""
    if not isinstance(value, str):
        return None
    m = _ISO_TIME.match(value)
    if m is None:
        return None
    try:
        whole = calendar.timegm(time.strptime(m.group(1), "%Y-%m-%dT%H:%M:%S"))
    except ValueError:
        return None
    if time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(whole)) != m.group(1):
        return None
    return whole + (float("0" + m.group(2)) if m.group(2) else 0.0)


def verify_webhook(
    headers: Mapping[str, Any],
    body: Union[str, bytes],
    *,
    jwks: Optional[Mapping[str, Any]] = None,
    project: Optional[str] = None,
    max_age: float = WEBHOOK_MAX_AGE_SECONDS,
) -> dict[str, Any]:
    """
    Verify a webhook from me.ochk.io and return its parsed body.

    Pass the request headers and the raw body, before any JSON parsing, and
    ``project``, your project key. The signature is Ed25519 over those bytes:
    ``OC-Signature`` (hex) under the key named by ``OC-Key-Id``, from
    ``https://me.ochk.io/api/dev-jwks`` (cached for an hour; pass ``jwks`` to
    verify offline).

    Every delivery signs its ``id``, ``project_key`` and ``issued_at``. One key
    signs every project's deliveries, so a delivery signed for another project
    is refused as ``"project"``. ``project`` is optional until the next major
    version, and a call without it warns once per process. A delivery signed
    more than ``max_age`` seconds ago (a day), or more than five minutes ahead
    of this clock, is refused as ``"stale"``; one without the three fields as
    ``"incomplete"``. A delivery may arrive more than once, a retry signed
    again with a new ``issued_at``, so deduplicate on its ``id``.

    Raises :class:`InvalidWebhook` on any failure, and ``TypeError``, before it
    reads the delivery, unless ``max_age`` is a finite number above 0.
    """
    if not _finite(max_age) or max_age <= 0:
        raise TypeError(f"max_age must be a finite number of seconds above 0, got {max_age!r}")
    if project is None:
        _warn_no_project_once()
    sig_hex = _header(headers, "OC-Signature")
    kid = _header(headers, "OC-Key-Id")
    if not sig_hex or not kid:
        raise InvalidWebhook("missing")
    try:
        signature = bytes.fromhex(js_strip(sig_hex))
    except ValueError as err:
        raise InvalidWebhook("malformed") from err
    if len(signature) != 64:
        raise InvalidWebhook("malformed")

    if jwks is not None:
        try:
            key = _import_jwks(dict(jwks)).get(kid)
        except ValueError as err:
            raise InvalidWebhook("unknown_key") from err
    else:
        try:
            key = _webhook_keys.get(kid)
        except (httpx.HTTPError, ValueError) as err:
            raise InvalidWebhook("key_set_unavailable") from err
    if key is None:
        raise InvalidWebhook("unknown_key")

    raw = body.encode("utf-8") if isinstance(body, str) else bytes(body)
    try:
        key.verify(signature, raw)
    except InvalidSignature as err:
        raise InvalidWebhook("signature") from err
    try:
        parsed = json.loads(raw)
    except ValueError as err:
        raise InvalidWebhook("malformed") from err
    if not isinstance(parsed, dict):
        raise InvalidWebhook("malformed")
    sent_at = _iso_time(parsed.get("issued_at"))
    if (
        not isinstance(parsed.get("id"), str)
        or not parsed["id"]
        or not isinstance(parsed.get("project_key"), str)
        or not parsed["project_key"]
        or sent_at is None
    ):
        raise InvalidWebhook("incomplete")
    if project is not None and parsed["project_key"] != project:
        raise InvalidWebhook("project")
    age = time.time() - sent_at
    if age > max_age or -age > _WEBHOOK_FUTURE_SKEW_SECONDS:
        raise InvalidWebhook("stale")
    return parsed
