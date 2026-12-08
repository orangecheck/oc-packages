"""A second implementation of the parts of keys-v1.json that need no curve
math: the PRF salt, both recovery phrases, both key-encryption keys, every
lock's additional data and ciphertext, v1 and v2, every open, each rotation's
bundle and copies and what ochk.io's commit keeps, the record texts and ids,
the publication tags, and the key-holder rule over records whose signatures
it takes as given, and the handover: HPKE (RFC 9180) base mode for
DHKEM(X25519, HKDF-SHA256), HKDF-SHA256 and AES-256-GCM, checked first against
the CFRG vector in test/hpke-cfrg-vector.json, then every custody seal and
handover rebuilt byte for byte and opened; and the opener's job and call
texts, with their Ed25519 signatures. Written from the README's
description and the RFC against Python's standard library and `cryptography`,
not from the TypeScript.

    python3 -I keys/test/check_vectors.py keys/test-vectors/keys-v1.json
"""

import base64
import hashlib
import hmac
import json
import os
import sys
import unicodedata

from cryptography.exceptions import InvalidSignature, InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat


def b64u(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def hkdf(ikm, info):
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=info).derive(ikm)


def aad(copy):
    v2 = copy.get("v") == 2
    lines = ["oc-keys:lock:v2" if v2 else "oc-keys:lock:v1", f"method: {copy['method']}", f"did_oc: {copy['did_oc']}"]
    if copy["method"] == "passkey":
        lines.append(f"credential_id: {copy['credential_id']}")
    lines.append(f"address: {copy['address']}")
    if v2:
        lines.append(f"kid: {copy['kid']}")
    return ("\n".join(lines) + "\n").encode()


def bundle_aad(b):
    return f"oc-keys:bundle:v2\ndid_oc: {b['did_oc']}\naddress: {b['address']}\nkid: {b['kid']}\n".encode()


# HPKE, RFC 9180, base mode only: DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, AES-256-GCM.
KEM_SUITE = b"KEM" + (0x0020).to_bytes(2, "big")
HPKE_SUITE = b"HPKE" + (0x0020).to_bytes(2, "big") + (0x0001).to_bytes(2, "big") + (0x0002).to_bytes(2, "big")


def labeled_extract(suite, salt, label, ikm):
    return hmac.new(salt, b"HPKE-v1" + suite + label + ikm, hashlib.sha256).digest()


def labeled_expand(suite, prk, label, info, length):
    labeled_info = length.to_bytes(2, "big") + b"HPKE-v1" + suite + label + info
    out, block, i = b"", b"", 1
    while len(out) < length:
        block = hmac.new(prk, block + labeled_info + bytes([i]), hashlib.sha256).digest()
        out += block
        i += 1
    return out[:length]


def x25519_public(sk):
    return X25519PrivateKey.from_private_bytes(sk).public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)


def derive_key_pair(ikm):
    dkp_prk = labeled_extract(KEM_SUITE, b"", b"dkp_prk", ikm)
    sk = labeled_expand(KEM_SUITE, dkp_prk, b"sk", b"", 32)
    return sk, x25519_public(sk)


def kem_shared(dh, enc, pk_r):
    eae_prk = labeled_extract(KEM_SUITE, b"", b"eae_prk", dh)
    return labeled_expand(KEM_SUITE, eae_prk, b"shared_secret", enc + pk_r, 32)


def key_schedule(shared, info):
    psk_id_hash = labeled_extract(HPKE_SUITE, b"", b"psk_id_hash", b"")
    info_hash = labeled_extract(HPKE_SUITE, b"", b"info_hash", info)
    context = b"\x00" + psk_id_hash + info_hash
    secret = labeled_extract(HPKE_SUITE, shared, b"secret", b"")
    return labeled_expand(HPKE_SUITE, secret, b"key", context, 32), labeled_expand(HPKE_SUITE, secret, b"base_nonce", context, 12)


def hpke_seal(pk_r, info, aad, pt, ikm_e):
    sk_e, enc = derive_key_pair(ikm_e)
    dh = X25519PrivateKey.from_private_bytes(sk_e).exchange(X25519PublicKey.from_public_bytes(pk_r))
    key, nonce = key_schedule(kem_shared(dh, enc, pk_r), info)
    return enc, AESGCM(key).encrypt(nonce, pt, aad)


def hpke_open(sk_r, enc, info, aad, ct):
    """The plaintext, or None when the key, the encapsulation, the ciphertext or the additional data is wrong."""
    try:
        dh = X25519PrivateKey.from_private_bytes(sk_r).exchange(X25519PublicKey.from_public_bytes(enc))
    except ValueError:
        return None
    key, nonce = key_schedule(kem_shared(dh, enc, x25519_public(sk_r)), info)
    try:
        return AESGCM(key).decrypt(nonce, ct, aad)
    except InvalidTag:
        return None


def check_cfrg():
    raw = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "hpke-cfrg-vector.json"), "rb").read()
    e = json.loads(raw)["entry"]
    assert (e["mode"], e["kem_id"], e["kdf_id"], e["aead_id"]) == (0, 0x20, 0x01, 0x02)
    h = bytes.fromhex
    assert derive_key_pair(h(e["ikmR"])) == (h(e["skRm"]), h(e["pkRm"])), "DeriveKeyPair"
    assert derive_key_pair(h(e["ikmE"])) == (h(e["skEm"]), h(e["pkEm"])), "DeriveKeyPair"
    sk_e = h(e["skEm"])
    dh = X25519PrivateKey.from_private_bytes(sk_e).exchange(X25519PublicKey.from_public_bytes(h(e["pkRm"])))
    assert kem_shared(dh, h(e["enc"]), h(e["pkRm"])) == h(e["shared_secret"]), "Encap"
    assert key_schedule(h(e["shared_secret"]), h(e["info"])) == (h(e["key"]), h(e["base_nonce"])), "KeySchedule"
    first = e["encryptions"][0]
    assert hpke_seal(h(e["pkRm"]), h(e["info"]), h(first["aad"]), h(first["pt"]), h(e["ikmE"])) == (h(e["enc"]), h(first["ct"]))
    assert hpke_open(h(e["skRm"]), h(e["enc"]), h(e["info"]), h(first["aad"]), h(first["ct"])) == h(first["pt"])
    assert hpke_open(h(e["skRm"]), h(e["enc"]), h(e["info"]), h(first["aad"]) + b"x", h(first["ct"])) is None
    return 1


def custody_seal_aad(did_oc, address, kid):
    return b"".join(len(f).to_bytes(4, "big") + f for f in (s.encode() for s in ("oc-custody-seal:v1", did_oc, address, kid)))


def job_text(kid, j):
    """The text a job's signature covers: LF lines, the binding by its SHA-256, one final LF."""
    lines = [
        "oc-keys:job:v1",
        f"kid: {kid}",
        f"handover_id: {j['handover_id']}",
        f"takeover_id: {j['takeover_id']}",
        f"did_oc: {j['did_oc']}",
        f"address: {j['address']}",
        f"binding_id: {j['binding_id']}",
        f"binding_sha256: {hashlib.sha256(j['binding'].encode()).hexdigest()}",
        f"seal_kid: {j['sealed']['kid']}",
        f"enc: {j['sealed']['enc']}",
        f"ct: {j['sealed']['ct']}",
        f"frame_key: {j['frame_key']}",
        f"not_after: {j['not_after']}",
    ]
    return "\n".join(lines) + "\n"


def reseal_job_text(kid, j):
    """The text a re-seal job's signature covers: as a job's, with to_kid in place of the frame key."""
    lines = [
        "oc-keys:reseal:v1",
        f"kid: {kid}",
        f"reseal_id: {j['reseal_id']}",
        f"did_oc: {j['did_oc']}",
        f"address: {j['address']}",
        f"binding_id: {j['binding_id']}",
        f"binding_sha256: {hashlib.sha256(j['binding'].encode()).hexdigest()}",
        f"seal_kid: {j['sealed']['kid']}",
        f"enc: {j['sealed']['enc']}",
        f"ct: {j['sealed']['ct']}",
        f"to_kid: {j['to_kid']}",
        f"not_after: {j['not_after']}",
    ]
    return "\n".join(lines) + "\n"


def request_text(i):
    """The text an opener call's signature covers: kid, method, path, time, the body's SHA-256."""
    body = hashlib.sha256(i["body"].encode()).hexdigest()
    return "\n".join(["oc-key-opener:request:v1", i["kid"], i["method"], i["path"], i["ts"], body]) + "\n"


def ed25519_verifies(public_key, sig, text):
    try:
        Ed25519PublicKey.from_public_bytes(b64u(public_key)).verify(b64u(sig), text.encode())
        return True
    except InvalidSignature:
        return False


def handover_aad(f):
    lines = [
        "oc-keys:handover:v1",
        f"did_oc: {f['did_oc']}",
        f"address: {f['address']}",
        f"binding: {f['binding']}",
        f"takeover_id: {f['takeover_id']}",
        f"frame_key: {f['frame_key']}",
    ]
    return ("\n".join(lines) + "\n").encode()


# The BIP-39 English list, pinned to the hash of bitcoin/bips bip-0039/english.txt.
WORDLIST_SHA256 = "2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda"


def wordlist():
    raw = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "bip39-english.txt"), "rb").read()
    assert hashlib.sha256(raw).hexdigest() == WORDLIST_SHA256, "bip39-english.txt is not the BIP-39 list"
    words = raw.decode().split("\n")[:-1]
    assert len(words) == 2048
    return words


def bip39_phrase(entropy, words):
    bits = len(entropy) * 8
    n = (int.from_bytes(entropy, "big") << (bits // 32)) | (hashlib.sha256(entropy).digest()[0] >> (8 - bits // 32))
    count = (bits + bits // 32) // 11
    return " ".join(words[(n >> (11 * (count - 1 - i))) & 0x7FF] for i in range(count))


def bip39_entropy(phrase, words, count=24):
    """The entropy a phrase of `count` words encodes, or None: a bad word, count or checksum."""
    ws = phrase.split(" ")
    if len(ws) != count or any(w not in words for w in ws):
        return None
    cs = count * 11 // 33
    e = (sum(words.index(w) << (11 * (count - 1 - i)) for i, w in enumerate(ws)) >> cs).to_bytes(count * 4 // 3, "big")
    return e if bip39_phrase(e, words) == phrase else None


def bip39_seed(mnemonic):
    m = unicodedata.normalize("NFKD", mnemonic).encode()
    return hashlib.pbkdf2_hmac("sha512", m, b"mnemonic", 2048)


def open_copy(copy, key):
    try:
        return AESGCM(key).decrypt(b64u(copy["nonce"]), b64u(copy["ciphertext"]), aad(copy))
    except InvalidTag:
        return None


def canonical_text(t):
    return t.endswith("\n") and not t.endswith("\n\n") and "\r" not in t and all(32 <= ord(c) < 127 for c in t[:-1].replace("\n", " "))


def fields(text):
    lines = text[:-1].split("\n")
    return lines[0], dict(line.split(": ", 1) for line in lines[1:])


def rid(text):
    return hashlib.sha256(text.encode()).hexdigest()


def earliest(a, b):
    return a if b is None else b if a is None else min(a, b)


ANCHOR_TAG = b"oc-attest-key:anchor:v1"
SLOTS = {
    "binding": ("issuer_sig", "address_sig", "nostr_sig"),
    "takeover": ("issuer_sig", "address_sig", "nostr_sig"),
    "retire": ("issuer_sig", "address_sig", "nostr_sig"),
    "issuer": ("old_sig", "new_sig"),
    "wallet-link": ("address_sig", "wallet_sig"),
    "wallet-unlink": ("address_sig", "wallet_sig"),
}


def sig_bytes(slot, v):
    """A signature's bytes in its one canonical spelling, or None: padded base64, or BIP-340's 64 bytes in lowercase hex."""
    if not isinstance(v, str):
        return None
    if slot == "nostr_sig":
        return bytes.fromhex(v) if len(v) == 128 and all(c in "0123456789abcdef" for c in v) else None
    try:
        b = base64.b64decode(v, validate=True)
    except ValueError:
        return None
    return b if base64.b64encode(b).decode() == v else None


def anchor_preimage(env):
    """What a copy's proof stamps, before its SHA-256 (README section 4): tag, id, each signature slot, each length-framed."""
    if not isinstance(env, dict) or not isinstance(env.get("record"), str) or not canonical_text(env["record"]):
        return None
    head = fields(env["record"])[0]
    kind = head[len("oc-attest-key:") : -len(":v1")] if head.startswith("oc-attest-key:") and head.endswith(":v1") else None
    if kind not in SLOTS:
        return None
    parts = [ANCHOR_TAG, hashlib.sha256(env["record"].encode()).digest()]
    for slot in SLOTS[kind]:
        # An empty signature is none, so it never frames like a missing slot.
        b = b"" if slot not in env else sig_bytes(slot, env[slot]) or None
        if b is None:
            return None
        parts.append(b)
    return b"".join(len(p).to_bytes(4, "big") + p for p in parts)


def anchor_digest(env):
    pre = anchor_preimage(env)
    return None if pre is None else hashlib.sha256(pre).hexdigest()


def covering(r):
    """The height a copy's checked proof gives it: only a proof of the copy's own anchor digest counts."""
    a = r.get("anchor")
    return a["height"] if a is not None and a["digest"] == anchor_digest(r["envelope"]) else None


RETIRE = "oc-attest-key:retire:v1"
BINDING = "oc-attest-key:binding:v1"
TAKEOVER = "oc-attest-key:takeover:v1"


UNREAD = {"status": "refused", "reason": "unavailable"}


def refused(reason):
    return {"status": "refused", "reason": reason}


# The issuer terms and suspects every record and key-holder vector is read under (the file's `issuer`, ki01), and
# the header chain, set by main.
TERMS = []
SUSPECTS = []
HEADERS = {}
TERM_CASES = {
    ("kh18", "naming a block before its issuer's term: outside it, and with no anchor every signature unread"),
    ("kh18", "a user binding under an issuer the verifier does not hold: ignored"),
}


ISSUER_KEYS = {"record", "old_sig", "new_sig", "ots"}
# Cases whose records carry a signature the vector calls bad: a hand-over, or an issuer signature by another key.
# This checker takes signatures as given, so it skips them.
SIG_CASES = {
    ("ki03", None),
    ("kh16", "the same, carrying signatures by keys that are not the address's"),
    ("kh18", "E's owner, with an issuer signature by E's own key naming the issuer: plain Bitcoin"),
    ("kh18", "E's owner, naming the old issuer: plain Bitcoin"),
    ("kh18", "A's binding with an issuer signature by another key, alone: noise"),
}


def resolve_issuers(named, lookup, headers):
    """The issuer terms (README section 4): forward from the first issuer, a term ending at its earliest anchored hand-over,
    and the suspects: the key each other hand-over out of a walked issuer names, anchored or not, and onward from each."""
    if unchecked(lookup):
        return {"ok": False, "reason": "anchor_unchecked"}
    if not lookup["complete"]:
        return {"ok": False, "reason": "unavailable"}
    valid = {}
    for r in lookup["records"]:
        e, a = r["envelope"], covering(r)
        if not isinstance(e, dict) or set(e) - ISSUER_KEYS or not all(isinstance(e.get(k), str) for k in ("record", "old_sig", "new_sig")):
            continue
        head, f = fields(e["record"])
        if head != "oc-attest-key:issuer:v1":
            continue
        on_chain = headers.get(f["since_height"]) == f["since_block"]
        garbage = a is not None and not is_height(a)
        # Off the chain a since block can name any height, so only an on-chain one bounds the anchor.
        bad_anchor = garbage or (on_chain and a is not None and a <= int(f["since_height"]))
        prev = valid.get(rid(e["record"]), {"anchor": None, "bad": None})
        bad = "bad_anchor" if bad_anchor or prev["bad"] == "bad_anchor" else None if on_chain else "issuer_record_unverified"
        valid[rid(e["record"])] = {"f": f, "anchor": earliest(prev["anchor"], None if garbage else a), "bad": bad}
    terms, seen, aside = [{"address": named, "from": 0}], {named}, []
    while True:
        last = terms[-1]
        out_of = [x for x in valid.values() if x["f"]["old"] == last["address"]]
        out = [x for x in out_of if int(x["f"]["since_height"]) >= last["from"]]
        if not out:
            aside += [x["f"]["new"] for x in out_of]
            break
        if any(x["bad"] == "bad_anchor" for x in out):
            return {"ok": False, "reason": "bad_anchor"}
        anchors = [x["anchor"] for x in out if x["anchor"] is not None]
        if not anchors:
            return {"ok": False, "reason": "handover_unanchored"}
        ends = [x for x in out if x["anchor"] == min(anchors)]
        if len(ends) > 1:
            return {"ok": False, "reason": "conflicting_issuer_records"}
        x = ends[0]
        if x["bad"]:
            return {"ok": False, "reason": x["bad"]}
        if x["f"]["new"] in seen:
            return {"ok": False, "reason": "issuer_loop"}
        seen.add(x["f"]["new"])
        aside += [y["f"]["new"] for y in out_of if y is not x]
        last["until"] = {"since": int(x["f"]["since_height"]), "anchoredAt": min(anchors)}
        terms.append({"address": x["f"]["new"], "from": int(x["f"]["since_height"])})
    suspects = set()
    while aside:
        s = aside.pop()
        if s in seen or s in suspects:
            continue
        suspects.add(s)
        aside += [y["f"]["new"] for y in valid.values() if y["f"]["old"] == s]
    return {"ok": True, "terms": terms, "suspects": sorted(suspects)}


def context_terms(issuer, headers):
    """The terms and suspects the first issuer and the file's complete read resolve to."""
    r = resolve_issuers(issuer["named"], issuer["lookup"], headers)
    assert r["ok"], r
    return r["terms"], r["suspects"]


def unchecked(lookup):
    """Whether a copy came with neither a proof nor null: its anchor was not checked (README section 4)."""
    proof = lambda a: isinstance(a, dict) and isinstance(a.get("digest"), str) and type(a.get("height")) in (int, float)
    return any("anchor" not in r or not (r["anchor"] is None or proof(r["anchor"])) for r in lookup["records"])


def is_height(h):
    return type(h) is int and h >= 0


ENVELOPE_KEYS = {"record", "issuer_sig", "address_sig", "nostr_sig", "ots"}
# Outside every term, or by a suspect: a binding or takeover that verifies in full may still hold the key.
UNPLACED = {"issuer_not_yet", "issuer_retired", "issuer_suspect"}


def shaped(env):
    """An address record's envelope as far as this checker reads one: string fields, canonical text, a known header."""
    return (
        isinstance(env, dict)
        and not set(env) - ENVELOPE_KEYS
        and all(isinstance(x, str) for x in env.values())
        and canonical_text(env.get("record", ""))
        and fields(env["record"])[0] in (BINDING, TAKEOVER, RETIRE)
    )


def copy_check(env, a, place=True, suspects=None):
    """Why a copy fails, in the README's order, or None; signatures taken as given. Placement comes before the anchor,
    and an anchor at or below a since block counts against one on the chain only."""
    head, f = fields(env["record"])
    term = next((t for t in TERMS if t["address"] == f["issuer"]), None)
    suspect = term is None and f["issuer"] in (SUSPECTS if suspects is None else suspects)
    if term is None and (place or not suspect):
        return "issuer_suspect" if suspect else "issuer_unknown"
    if a is not None and not is_height(a):
        return "bad_anchor"
    if place and int(f["since_height"]) < term["from"]:
        return "issuer_not_yet"
    if place and "until" in term and (a is None or a > term["until"]["anchoredAt"]):
        return "issuer_retired"
    block = HEADERS.get(f["since_height"])
    if block == f["since_block"] and a is not None and a <= int(f["since_height"]):
        return "bad_anchor"
    if head != RETIRE:
        if "address_sig" not in env:
            return "address_sig_missing"
        if "nostr_sig" not in env:
            return "nostr_sig_missing"
    elif "address_sig" in env or "nostr_sig" in env:
        return "custodial_key_signed"
    if block != f["since_block"]:
        return "since_unverified" if block is None else "since_not_on_chain"
    return None


# The record failures that need no signature check, so this checker sees them.
SEEN_FAILURES = UNPLACED | {"issuer_unknown", "bad_anchor", "address_sig_missing", "nostr_sig_missing", "custodial_key_signed"}
SEEN_FAILURES |= {"since_unverified", "since_not_on_chain"}


def holder(address, lookup, named_binding=None, no_terms=False, suspects=None):
    """The key-holder state from records whose signatures are taken as given (README section 4)."""
    if unchecked(lookup):
        return refused("anchor_unchecked")
    if not lookup["complete"]:
        # Short of the floor only the user's key resolves, from the records in hand.
        s = holder(address, dict(lookup, complete=True), named_binding, no_terms, suspects)
        return dict(s, read="partial") if s["status"] == "bound" and s["holder"] == "user" else UNREAD
    if no_terms:
        # Without terms only a binding or takeover the address's own key signed could count.
        own = [r for r in lookup["records"] if "address_sig" in r["envelope"] and fields(r["envelope"]["record"])[0] != RETIRE]
        return UNREAD if named_binding or any(fields(r["envelope"]["record"])[1].get("address") == address for r in own) else {"status": "unbound"}
    valid, broken, outside, aside = {}, {}, {}, {}
    for r in lookup["records"]:
        env, a = r["envelope"], covering(r)
        if not shaped(env):
            continue
        head, f = fields(env["record"])
        i, why = rid(env["record"]), copy_check(env, a, True, suspects)
        if why in UNPLACED:
            custodial = head == TAKEOVER or (head == BINDING and f["key_holder"] == "orangecheck")
            late_why = copy_check(env, a, False, suspects)
            if custodial and f["address"] == address and late_why is None:
                outside[i] = (head, f, earliest(outside[i][2] if i in outside else None, a), None)
            elif custodial and f["address"] == address and "address_sig" in env:
                # Its issuer and the address's own key signed it: never noise, whatever check it fails after them.
                prev = aside.get(i)
                aside[i] = (head, f, earliest(prev[2] if prev else None, a), "bad_anchor" if prev and prev[3] == "bad_anchor" else late_why)
            continue
        # Noise unless a trusted issuer signed it, and for a binding or takeover the address's own key.
        if why == "issuer_unknown" or f["address"] != address or (head != RETIRE and "address_sig" not in env):
            continue
        into = valid if why is None else broken
        prev = into.get(i)
        reason = None if why is None else "bad_anchor" if prev and prev[3] == "bad_anchor" else why
        into[i] = (head, f, earliest(prev[2] if prev else None, a), reason)
    for i in valid:
        broken.pop(i, None)
    # A copy outside a term is a later copy of a record that counts, not another record.
    for i in list(valid) + list(broken):
        outside.pop(i, None)
    # Held aside with no copy that verifies: a bad anchor refuses every signature, anything else holds unread from its anchor.
    for i, x in aside.items():
        if i not in valid and i not in broken and i not in outside:
            if x[3] == "bad_anchor":
                broken[i] = x
            else:
                outside[i] = x[:3] + (None,)
    late = [(i, x) for i, x in outside.items() if x[0] == BINDING]
    # The one that reaches the most signatures: one no proof covers yet, else the earliest anchored.
    first = min(late, key=lambda e: (-1 if e[1][2] is None else e[1][2], e[0])) if late else None
    takeovers = [(i, x) for i, x in outside.items() if x[0] == TAKEOVER]
    return settle({"named": named_binding, "unplaced": first, "ids": {i for i, _ in late}, "takeovers": takeovers}, valid, broken)


def at_key(key, a):
    return {} if a is None else {key: a}


def latest(es):
    """Of records that refuse together, the one that appeared last: the highest anchor, any unanchored one above all."""
    return max(es, key=lambda e: (float("inf") if e[1][2] is None else e[1][2], e[0]))


def settle(u, valid, broken):
    def refuse_by(reason, e):
        # A refusal names its record: a signature anchored below that record reads as without it (README section 5).
        without = settle(u, {k: x for k, x in valid.items() if k != e[0]}, {k: x for k, x in broken.items() if k != e[0]})
        return dict(refused(reason), cause=e[0], without=without, **at_key("cause_anchored_at", e[1][2]))

    def unverified(es):
        if not es:
            return None
        # A bad anchor shows the caller's own proof check failed, which no key can make.
        return refused("bad_anchor") if any(x[3] == "bad_anchor" for _, x in es) else refuse_by("record_unverified", latest(es))

    held = unverified([(i, x) for i, x in broken.items() if x[0] != RETIRE])
    if held:
        return held
    bindings = [(i, x) for i, x in valid.items() if x[0] == BINDING]
    takeovers = [(i, x) for i, x in valid.items() if x[0] == TAKEOVER]
    if len(bindings) > 1:
        return refuse_by("conflicting_bindings", latest(bindings))
    if not bindings:
        if takeovers:
            return refuse_by("takeover_without_binding", latest(takeovers))
        if u["unplaced"] and (u["named"] is None or u["named"] in u["ids"]):
            return dict(status="unplaced", unplaced=u["unplaced"][0], **at_key("unplaced_anchored_at", u["unplaced"][1][2]))
        return refused("named_binding_missing") if u["named"] else {"status": "unbound"}
    bid, (_, b, b_anchor, _) = bindings[0]
    if u["named"] and u["named"] != bid:
        return refused("named_binding_missing")
    state = {"status": "bound", "born": b["key_holder"], "holder": b["key_holder"], "binding": bid}
    if b_anchor is not None:
        state["_binding_anchored_at"] = b_anchor
    strays = [e for e in takeovers if e[1][1]["binding"] != bid]
    if strays:
        return refuse_by("takeover_without_binding", latest(strays))
    if len(takeovers) > 1:
        return refuse_by("conflicting_takeovers", latest(takeovers))
    t = takeovers[0] if takeovers else None
    fits = lambda tf: (tf["did_oc"], tf["nostr"]) == (b["did_oc"], b["nostr"])
    since = lambda e: int(e[1][1]["since_height"])
    if t:
        if b["key_holder"] != "orangecheck":
            return refuse_by("takeover_of_user_binding", t)
        if not fits(t[1][1]):
            return refuse_by("takeover_mismatch", t)
        if since(t) < int(b["since_height"]):
            return refuse_by("takeover_before_binding", t)
        state.update(holder="user", takeover=t[0], takeover_since=since(t), **at_key("takeover_anchored_at", t[1][2]))
    # A retire counts only against the custodial binding it names; after a takeover, only if anchored before it could be made.
    retiring = lambda m: [(i, x) for i, x in m.items() if x[0] == RETIRE and x[1]["binding"] == bid and b["key_holder"] == "orangecheck"]
    retires, broken_retires = retiring(valid), retiring(broken)
    before = lambda h: lambda e: e[1][2] is not None and e[1][2] <= h
    # A takeover no term holds, of this binding while orangecheck holds it: the lowest since block.
    outs = [e for e in u["takeovers"] if not t and b["key_holder"] == "orangecheck" and e[1][1]["binding"] == bid and fits(e[1][1])]
    outs = sorted((e for e in outs if since(e) >= int(b["since_height"])), key=lambda e: (since(e), e[0]))
    # A retire anchored at or below its since block stands; any other gives way to it, as to a takeover.
    out = outs[0] if outs and not any(map(before(since(outs[0])), retires)) else None
    line = since(t) if t else since(out) if out else None
    if line is not None:
        if t and any(map(before(line), retires)):
            return refuse_by("takeover_after_retire", t)
        broken_retires, retires = [e for e in broken_retires if before(line)(e)], []
    held = unverified(broken_retires)
    if held:
        return held
    if len(retires) > 1:
        return refuse_by("conflicting_retires", latest(retires))
    if retires:
        r = retires[0]
        if r[1][1]["did_oc"] != b["did_oc"]:
            return refuse_by("retire_mismatch", r)
        if since(r) < int(b["since_height"]):
            return refuse_by("retire_before_binding", r)
        state.update(holder="retired", retire=r[0], retire_reason=r[1][1]["reason"])
    if out:
        state.update(unplaced_takeover=out[0], unplaced_takeover_since=since(out))
    if u["unplaced"]:
        state.update(unplaced=u["unplaced"][0], **at_key("unplaced_anchored_at", u["unplaced"][1][2]))
    return state


def public(state):
    """A state as the vectors write it: without this checker's own working fields."""
    return {k: public(v) if k == "without" else v for k, v in state.items() if not k.startswith("_")}


NO_READ = {"accept": False, "reason": "unread"}
BAD_EVIDENCE = {"accept": False, "reason": "bad_evidence"}


def bad_evidence(ev):
    a, m, live = ev.get("anchoredAt"), ev.get("madeAfter"), ev.get("live")
    if any(h is not None and not is_height(h) for h in (a, m)) or (live is not None and not isinstance(live, bool)):
        return True
    return a is not None and m is not None and m >= a


def reaches(state, a):
    """Whether a custodial binding no term holds reaches a signature: one not anchored below it, every one while none covers it."""
    u = state.get("unplaced_anchored_at")
    return u is None or a is None or a >= u


def judge(state, ev):
    """The signature rule (README section 5), from the state alone."""
    a = ev.get("anchoredAt")
    if state["status"] == "refused":
        if "cause" in state and a is not None:
            if bad_evidence(ev):
                return BAD_EVIDENCE
            # While no proof covers the record, it makes an anchored signature at most unread.
            if "cause_anchored_at" not in state:
                v = judge(state["without"], ev)
                return NO_READ if v["accept"] else v
            if a < state["cause_anchored_at"]:
                return judge(state["without"], ev)
        return {"accept": False, "reason": "unread" if state["reason"] == "unavailable" else "unresolved"}
    if state["status"] == "unbound":
        return {"accept": True, "reason": "unbound"}
    if bad_evidence(ev):
        return BAD_EVIDENCE
    if state["status"] == "unplaced":
        return NO_READ if reaches(state, a) else {"accept": True, "reason": "before_binding"}
    j = judge_bound(state, a, ev.get("madeAfter"), ev.get("live"))
    if j["accept"] and "unplaced" in state and reaches(state, a):
        j = NO_READ
    if state.get("read") != "partial":
        return j
    # From a partial read only an acceptance stands.
    return dict(j, read="partial") if j["accept"] else NO_READ


def judge_bound(state, a, m, live):
    # No key ochk.io holds signed before its binding was anchored.
    if state["born"] == "orangecheck" and a is not None and a < state.get("_binding_anchored_at", -1):
        return {"accept": True, "reason": "before_binding"}
    # Above the since block of a takeover no term holds, nothing is known.
    if "unplaced_takeover" in state and (a is None or a > state["unplaced_takeover_since"]):
        return NO_READ
    if state["holder"] == "retired":
        return {"accept": False, "reason": "retired"}
    if state["holder"] == "orangecheck":
        return {"accept": False, "reason": "orangecheck_held"}
    if state["born"] == "user":
        return {"accept": True, "reason": "user_born"}
    if a is not None and a <= state["takeover_since"]:
        return {"accept": False, "reason": "before_takeover"}
    if live is True:
        return {"accept": True, "reason": "after_takeover"}
    if m is not None and "takeover_anchored_at" in state and m >= state["takeover_anchored_at"]:
        return {"accept": True, "reason": "after_takeover"}
    return {"accept": True, "reason": "ambiguous_window"}


BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"


def mainnet_p2wpkh(a):
    """A lowercase bc1q address with a 20-byte program and a good bech32 checksum (BIP-173)."""
    if not isinstance(a, str) or not a.startswith("bc1") or len(a) != 42 or any(c not in BECH32 for c in a[3:]):
        return False
    data = [BECH32.index(c) for c in a[3:]]
    chk = 1
    for v in [ord(c) >> 5 for c in "bc"] + [0] + [ord(c) & 31 for c in "bc"] + data:
        top, chk = chk >> 25, (chk & 0x1FFFFFF) << 5 ^ v
        for i, g in enumerate((0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3)):
            chk ^= g if (top >> i) & 1 else 0
    return chk == 1 and data[0] == 0


def b64url_canonical(s):
    if not isinstance(s, str) or not s or any(c not in "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_" for c in s):
        return False
    try:
        raw = base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
    except ValueError:
        return False
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode() == s


BUNDLE_KEYS = ["address", "ciphertext", "did_oc", "kid", "nonce", "v"]
KEY_COPY_KEYS = sorted(BUNDLE_KEYS + ["credential_id", "method"])


def did_oc_ok(did):
    return isinstance(did, str) and did.startswith("did:oc:") and len(did) == 39 and all(c in "0123456789abcdef" for c in did[7:])


def v2_shaped(o, keys):
    """A v2 bundle or passkey copy in its exact shape (README section 3): it says nothing of what opens it."""
    if not isinstance(o, dict) or sorted(o) != keys or o.get("v") != 2:
        return False
    if not did_oc_ok(o.get("did_oc")) or not mainnet_p2wpkh(o.get("address")):
        return False
    if not b64url_canonical(o.get("kid")) or len(b64u(o["kid"])) != 16:
        return False
    if not b64url_canonical(o.get("nonce")) or len(b64u(o["nonce"])) != 12 or not b64url_canonical(o.get("ciphertext")):
        return False
    return "method" not in keys or (o.get("method") == "passkey" and b64url_canonical(o.get("credential_id")))


def open_v2(copy, prf, bundle):
    """A v2 copy's K, and with it the bundle's I || W; or the first refusal. The address check is the curve's."""
    if not v2_shaped(copy, KEY_COPY_KEYS) or not v2_shaped(bundle, BUNDLE_KEYS):
        return "malformed"
    if any(copy[k] != bundle[k] for k in ("did_oc", "address", "kid")):
        return "bundle_mismatch"
    k = open_copy(copy, hkdf(prf, b"oc-keys/v1 passkey kek"))
    if k is None or len(k) != 32:
        return "lock_open_failed"
    try:
        pair = AESGCM(k).decrypt(b64u(bundle["nonce"]), b64u(bundle["ciphertext"]), bundle_aad(bundle))
    except InvalidTag:
        return "lock_open_failed"
    return pair if len(pair) == 64 else "lock_open_failed"


def rotation_commit(i):
    """What ochk.io's commit of a wallet_rotate keeps, stores and deletes (README section 3), or the first refusal."""
    depth, new = i.get("depth"), i.get("new_credential")
    restore = depth == "restore"

    def bad(reason):
        return {"ok": False, "reason": reason}

    if depth not in ("new_words", "new_lock", "restore") or restore != isinstance(new, str):
        return bad("malformed")
    b = i["bundle"]
    if not v2_shaped(b, BUNDLE_KEYS) or b["did_oc"] != i["did_oc"] or b["address"] != i["address"]:
        return bad("malformed")
    if not isinstance(i["copies"], list):
        return bad("malformed")
    stored = []
    for x in i["copies"]:
        if not isinstance(x, dict) or sorted(x) != ["copy", "credential_id"]:
            return bad("malformed")
        c = x["copy"]
        if not v2_shaped(c, KEY_COPY_KEYS) or c["credential_id"] != x["credential_id"] or c["credential_id"] in stored:
            return bad("malformed")
        if c["did_oc"] != i["did_oc"] or c["address"] != i["address"] or c["kid"] != b["kid"]:
            return bad("malformed")
        stored.append(c["credential_id"])
    old = i["state"]["bundle"]
    same = old is not None and old["kid"] == b["kid"]
    if (depth == "new_words" and old is not None and not same) or (depth != "new_words" and same):
        return bad("depth_mismatch")
    if restore and not i["state"]["phrase"]:
        return bad("no_phrase")
    held = [c["credential_id"] for c in i["state"]["copies"]]
    if any(s not in held and s != new for s in stored):
        return bad("unknown_credential")
    # New words keeps every v2 copy of the same K; a new lock and a restore keep only what they store.
    kept = [c["credential_id"] for c in i["state"]["copies"] if same and c["copy"]["v"] == 2 and c["copy"]["kid"] == b["kid"]]
    after = set(kept) | set(stored)
    if not after or (restore and new not in stored):
        return bad("last_way_in")
    return {
        "ok": True,
        "store": stored,
        "remove": [h for h in held if h not in after],
        "phrase": "keep" if restore else "delete",
        "phrase_removed": "keep" if restore else "clear",
    }


def authorize_text(i):
    """The lock authorization (README section 3), or None where a field cannot be carried."""
    hexd = "0123456789abcdef"
    did, op, nonce, cred = i.get("did_oc"), i.get("operation"), i.get("nonce"), i.get("credential_id")
    if not (isinstance(did, str) and did.startswith("did:oc:") and len(did) == 39 and all(c in hexd for c in did[7:])):
        return None
    if not mainnet_p2wpkh(i.get("address")) or not (isinstance(nonce, str) and len(nonce) == 64 and all(c in hexd for c in nonce)):
        return None
    if op in ("phrase_copy", "wallet_rotate"):
        if cred is not None:
            return None
        cred = "-"
    elif op not in ("add_passkey", "remove_passkey") or not b64url_canonical(cred):
        return None
    lines = [
        "oc-keys:authorize:v1",
        f"did_oc: {did}",
        f"address: {i['address']}",
        f"operation: {op}",
        f"credential_id: {cred}",
        f"nonce: {nonce}",
        "audience: ochk.io",
    ]
    return "\n".join(lines) + "\n"


def authorize_check(i):
    """ochk.io's check (README section 3), the signature taken as given: by signed_by over signed_text."""
    text = authorize_text(i["authorize"])
    if text is None or not isinstance(i.get("address_sig"), str) or not i["address_sig"]:
        return {"ok": False, "reason": "malformed"}
    address = i["authorize"]["address"]
    state = holder(address, i["lookup"])
    # Held unread by a binding or takeover no term holds, too: a live signature is unread.
    if state["status"] in ("refused", "unplaced") or "unplaced" in state or "unplaced_takeover" in state:
        return {"ok": False, "reason": "holder_unresolved"}
    if state["status"] != "bound" or state["holder"] != "user":
        return {"ok": False, "reason": "not_user_held"}
    binding = next(fields(r["envelope"]["record"])[1] for r in i["lookup"]["records"] if rid(r["envelope"]["record"]) == state["binding"])
    if binding["did_oc"] != i["authorize"]["did_oc"]:
        return {"ok": False, "reason": "not_user_held"}
    if i["signed_by"] != address or i["signed_text"] != text:
        return {"ok": False, "reason": "sig_invalid"}
    return {"ok": True}


def wallet_link(wallet, lookup, at=None):
    """Which identity a wallet's coins count for (README section 6), signatures taken as given."""
    if unchecked(lookup):
        return {"status": "refused", "reason": "anchor_unchecked"}
    if not lookup["complete"]:
        return {"status": "refused", "reason": "unavailable"}
    links, unlinks = {}, {}
    for r in lookup["records"]:
        env = r["envelope"]
        head, f = fields(env["record"])
        kind = {"oc-attest-key:wallet-link:v1": links, "oc-attest-key:wallet-unlink:v1": unlinks}.get(head)
        if kind is None or f["wallet"] != wallet:
            continue
        i = rid(env["record"])
        prev = kind.get(i)
        kind[i] = (f, earliest(prev[1] if prev else None, covering(r)), (prev[2] if prev else False) or "wallet_sig" in env)
    ends = {}
    for f, a, by_wallet in unlinks.values():
        l = links.get(f["link"])
        if l and (l[0]["did_oc"], l[0]["address"]) == (f["did_oc"], f["address"]):
            ends.setdefault(f["link"], []).append(a)
        elif by_wallet:
            return {"status": "refused", "reason": "unlink_without_link"}

    def ended(i, h):
        return any(u is not None and u <= h for u in ends.get(i, []))

    counted = sorted((a, i) for i, (f, a, _) in links.items() if a is not None and (at is None or a <= at))
    cur = None
    for h in sorted({a for a, _ in counted}):
        if cur and ended(cur, h):
            cur = None
        if cur:
            continue
        starting = [i for a, i in counted if a == h and not ended(i, h)]
        if len(starting) == 1:
            cur = starting[0]
    if cur is None or (ends.get(cur) if at is None else ended(cur, at)):
        return {"status": "none"}
    f, a, _ = links[cur]
    return {"status": "linked", "address": f["address"], "link": cur, "anchored_at": a, "_f": f}


def judge_link(address, identity, identity_lookup, link, wallet):
    """Whether the wallet's coins count for the address (README section 6), from the three states."""
    no = lambda reason: {"accept": False, "reason": reason}
    # A refusal from a record anchored above the link reads as without that record, as for any signature (README section 5).
    for key, s in (("identity", identity), ("wallet", wallet)):
        if link["status"] != "linked" or s["status"] != "refused" or "cause" not in s:
            continue
        args = dict({"identity": identity, "wallet": wallet}, **{key: s["without"]})
        if "cause_anchored_at" not in s:
            v = judge_link(address, args["identity"], identity_lookup, link, args["wallet"])
            return no("unread") if v["accept"] else v
        if link["anchored_at"] < s["cause_anchored_at"]:
            return judge_link(address, args["identity"], identity_lookup, link, args["wallet"])
    states = (link, identity, wallet)
    if any(x["status"] == "refused" for x in states):
        return no("unread" if all(x["reason"] == "unavailable" for x in states if x["status"] == "refused") else "unresolved")
    if link["status"] == "none":
        return no("not_linked")
    f = link["_f"]
    if f["address"] != address:
        return no("linked_elsewhere")
    if identity["status"] == "unbound":
        return no("unresolved")
    if identity["status"] == "unplaced":
        return no("unread")
    binding = next(fields(r["envelope"]["record"])[1] for r in identity_lookup["records"] if rid(r["envelope"]["record"]) == identity["binding"])
    if (binding["did_oc"], identity["binding"]) != (f["did_oc"], f["binding"]):
        return no("link_mismatch")
    if "takeover_since" in identity and int(f["since_height"]) < identity["takeover_since"]:
        return no("before_takeover")
    # The link names the binding, so it was made after it.
    ev = {"anchoredAt": max(link["anchored_at"], identity.get("_binding_anchored_at", 0)), "madeAfter": int(f["since_height"])}
    j = judge(identity, ev)
    if not j["accept"]:
        return no(j["reason"])
    w = judge(wallet, ev)
    if not w["accept"]:
        return no("unread" if w["reason"] == "unread" else "wallet_key_refused")
    return dict({"accept": True, "reason": "linked"}, **({"read": "partial"} if "read" in j or "read" in w else {}))


def main(path):
    d = json.load(open(path))
    checked = 0
    words = wordlist()
    assert d["constants"]["prf_salt"] == hashlib.sha256(b"oc-keys/v1 prf").hexdigest()
    by_id = {v["id"]: v for v in d["vectors"]}
    HEADERS.update(d["chain"]["headers"])
    TERMS[:], SUSPECTS[:] = context_terms(d["issuer"], d["chain"]["headers"])
    checked += check_cfrg()
    for name in ("custody_seal", "next_custody_seal", "frame", "other_frame"):
        k = d["burn_keys"][name]
        assert derive_key_pair(bytes.fromhex(k["ikm"])) == (bytes.fromhex(k["private_key"]), b64u(k["public_key"])), name
        checked += 1
    signers = {}
    for name in ("handover_signer", "opener"):
        k = d["burn_keys"][name]
        signers[name] = Ed25519PrivateKey.from_private_bytes(bytes.fromhex(k["seed"]))
        assert signers[name].public_key().public_bytes(Encoding.Raw, PublicFormat.Raw) == b64u(k["public_key"]), name
        checked += 1
    handover_pub, opener_pub = d["burn_keys"]["handover_signer"]["public_key"], d["burn_keys"]["opener"]["public_key"]
    seen = {}
    for v in d["vectors"]:
        cat = v["category"]
        if cat == "derivation":
            # Each phrase is the BIP-39 encoding of its 32-byte secret.
            i = bytes.fromhex(v["input"]["identity_secret"])
            w = bytes.fromhex(v["input"]["wallet_secret"])
            assert bip39_phrase(i, words) == v["expected"]["identity"]["mnemonic"], v["id"]
            assert bip39_phrase(w, words) == v["expected"]["wallet"]["mnemonic"], v["id"]
            seed = bip39_seed(v["expected"]["wallet"]["mnemonic"])
            root = hmac.new(b"Fedimint Client Salt", seed, hashlib.sha512).digest()
            assert root.hex() == v["expected"]["wallet"]["fedimint_root_prk"], v["id"]
            checked += 1
        elif cat in ("lock", "lock_phrase"):
            e = v["expected"]
            copy = e["copy"]
            assert aad(copy).decode() == e["aad"], v["id"]
            if cat == "lock":
                kek = hkdf(bytes.fromhex(v["input"]["prf_output"]), b"oc-keys/v1 passkey kek")
                want = bytes.fromhex(v["input"]["identity_secret"] + v["input"]["wallet_secret"])
            else:
                kek = hkdf(bytes.fromhex(v["input"]["wallet_secret"]), b"oc-keys/v1 phrase kek")
                want = bytes.fromhex(v["input"]["identity_secret"])
            assert kek.hex() == e["kek"], v["id"]
            sealed = AESGCM(kek).encrypt(b64u(v["input"]["nonce"]), want, aad(copy))
            assert sealed == b64u(copy["ciphertext"]), v["id"]
            assert open_copy(copy, kek) == want, v["id"]
            checked += 1
        elif cat == "open":
            for c in v.get("cases", [v]):
                kek = hkdf(bytes.fromhex(c["input"]["prf_output"]), b"oc-keys/v1 passkey kek")
                plain = open_copy(c["input"]["copy"], kek)
                if c["expected"]["reason"] == "lock_open_failed":
                    assert plain is None, (v["id"], c.get("name"))
                else:  # bundle_address_mismatch: it opens; the address check is the curve's
                    assert plain is not None and len(plain) == 64, v["id"]
                checked += 1
        elif cat == "open_phrase":
            for c in v["cases"]:
                if c["expected"]["reason"] == "lock_open_failed":
                    # B's phrase: W_B, from kd02, which is the wallet behind that phrase.
                    wb = bytes.fromhex(by_id["kd02"]["input"]["wallet_secret"])
                    assert c["input"]["phrase"] == by_id["kd02"]["expected"]["wallet"]["mnemonic"]
                    assert open_copy(c["input"]["copy"], hkdf(wb, b"oc-keys/v1 phrase kek")) is None
                elif c["expected"]["reason"] == "phrase_invalid":
                    # Not the BIP-39 encoding of 32 bytes; a valid 12-word phrase is refused for its length.
                    phrase = c["input"]["phrase"]
                    assert bip39_entropy(phrase, words) is None, (v["id"], c.get("name"))
                    if len(phrase.split(" ")) == 12:
                        assert bip39_entropy(phrase, words, 12) is not None, (v["id"], "a valid 12-word phrase")
                elif c["expected"]["reason"] == "bundle_address_mismatch":
                    wa = bytes.fromhex(by_id["kd01"]["input"]["wallet_secret"])
                    assert c["input"]["phrase"] == by_id["kd01"]["expected"]["wallet"]["mnemonic"]
                    plain = open_copy(c["input"]["copy"], hkdf(wa, b"oc-keys/v1 phrase kek"))
                    assert plain is not None and len(plain) == 32, v["id"]
                checked += 1
        elif cat == "lock_bundle":
            i, e = v["input"], v["expected"]
            b = e["bundle"]
            assert v2_shaped(b, BUNDLE_KEYS) and (b["kid"], b["did_oc"]) == (i["kid"], i["did_oc"]), v["id"]
            assert bundle_aad(b).decode() == e["aad"], v["id"]
            want = bytes.fromhex(i["identity_secret"] + i["wallet_secret"])
            assert AESGCM(bytes.fromhex(i["bundle_key"])).encrypt(b64u(i["nonce"]), want, bundle_aad(b)) == b64u(b["ciphertext"]), v["id"]
            assert e["opens"] == {"ok": True, "identity_secret": i["identity_secret"], "wallet_secret": i["wallet_secret"]}, v["id"]
            seen[cat] = seen.get(cat, 0) + 1
            checked += 1
        elif cat == "lock_v2":
            i, e = v["input"], v["expected"]
            copy, b, prf = e["copy"], i["bundle"], bytes.fromhex(i["prf_output"])
            assert v2_shaped(copy, KEY_COPY_KEYS) and copy["credential_id"] == i["credential_id"] and b["kid"] == i["kid"], v["id"]
            assert all(copy[k] == b[k] for k in ("did_oc", "address", "kid")), v["id"]
            assert aad(copy).decode() == e["aad"], v["id"]
            kek = hkdf(prf, b"oc-keys/v1 passkey kek")
            assert kek.hex() == e["kek"], v["id"]
            assert AESGCM(kek).encrypt(b64u(i["nonce"]), bytes.fromhex(i["bundle_key"]), aad(copy)) == b64u(copy["ciphertext"]), v["id"]
            o = e["opens"]
            assert open_v2(copy, prf, b) == bytes.fromhex(o["identity_secret"] + o["wallet_secret"]) and o["kid"] == i["kid"], v["id"]
            seen[cat] = seen.get(cat, 0) + 1
            checked += 1
        elif cat == "open_v2":
            for c in v["cases"]:
                i, want = c["input"], c["expected"]["reason"]
                r = open_v2(i["copy"], bytes.fromhex(i["prf_output"]), i["bundle"])
                if want == "bundle_address_mismatch":
                    # It opens; the I inside is B's, beside A's address.
                    a_addr, b_addr = by_id["kd01"]["expected"]["identity"]["address"], by_id["kd02"]["expected"]["identity"]["address"]
                    assert i["bundle"]["address"] == a_addr != b_addr, (v["id"], c["name"])
                    assert isinstance(r, bytes) and r[:32].hex() == by_id["kd02"]["input"]["identity_secret"], (v["id"], c["name"])
                else:
                    assert r == want, (v["id"], c["name"], r)
                seen[cat] = seen.get(cat, 0) + 1
                checked += 1
        elif cat == "rotate":
            i, e = v["input"], v["expected"]
            depth = i["depth"]
            ident, w = bytes.fromhex(i["identity_secret"]), bytes.fromhex(i["wallet_secret"])
            key, kid, after = bytes.fromhex(e["bundle_key"]), e["kid"], bytes.fromhex(e["wallet_secret"])
            new_k = (bytes.fromhex(i["new_bundle_key"]), i["new_kid"]) if "new_bundle_key" in i else None
            # What each depth draws: W for new words and new lock, K for new lock, restore and a first K; never I.
            if depth == "restore":
                assert i["bundle_key"] is None and "new_wallet_secret" not in i and after == w, v["id"]
            else:
                assert after == bytes.fromhex(i["new_wallet_secret"]) and after != w, v["id"]
            if depth == "new_words" and i["bundle_key"] is not None:
                assert new_k is None and (key, kid) == (bytes.fromhex(i["bundle_key"]), i["kid"]), v["id"]
            else:
                assert (key, kid) == new_k and kid != i["kid"], v["id"]
                assert i["bundle_key"] is None or key != bytes.fromhex(i["bundle_key"]), v["id"]
            assert after != ident and len(key) == 32 and ident.hex() == by_id["kd01"]["input"]["identity_secret"], v["id"]
            b = e["bundle"]
            assert v2_shaped(b, BUNDLE_KEYS) and (b["kid"], b["did_oc"]) == (kid, i["did_oc"]), v["id"]
            assert b["address"] == by_id["kd01"]["expected"]["identity"]["address"], v["id"]
            assert bundle_aad(b).decode() == e["aad"], v["id"]
            assert AESGCM(key).encrypt(b64u(i["nonce"]), ident + after, bundle_aad(b)) == b64u(b["ciphertext"]), v["id"]
            assert bip39_phrase(after, words) == e["phrase"], v["id"]
            assert e["opens"] == {"ok": True, "identity_secret": ident.hex(), "wallet_secret": after.hex()}, v["id"]
            assert len(i["copies"]) == len(e["copies"]), v["id"]
            for ci, ce in zip(i["copies"], e["copies"]):
                copy, prf = ce["copy"], bytes.fromhex(ci["prf_output"])
                assert v2_shaped(copy, KEY_COPY_KEYS) and ce["credential_id"] == ci["credential_id"] == copy["credential_id"], v["id"]
                assert all(copy[k] == b[k] for k in ("did_oc", "address", "kid")), v["id"]
                kek = hkdf(prf, b"oc-keys/v1 passkey kek")
                assert AESGCM(kek).encrypt(b64u(ci["nonce"]), key, aad(copy)) == b64u(copy["ciphertext"]), v["id"]
                assert open_v2(copy, prf, b) == ident + after, v["id"]
            seen[cat] = seen.get(cat, 0) + 1
            checked += 1
        elif cat == "rotate_commit":
            for c in v["cases"]:
                assert rotation_commit(c["input"]) == c["expected"], (v["id"], c["name"])
                seen[cat] = seen.get(cat, 0) + 1
                checked += 1
        elif cat == "anchor_digest":
            for c in v["cases"]:
                pre = anchor_preimage(c["input"])
                assert anchor_digest(c["input"]) == c["expected"]["digest"], (v["id"], c["name"])
                if pre is not None:
                    assert pre.hex() == c["expected"]["preimage"], (v["id"], c["name"])
                checked += 1
        elif cat == "record":
            for c in v.get("cases", [v]):
                # Every copy gives its anchor, a proof or null, but the one that shows leaving it out.
                assert ("anchor" not in c["input"]) == (c["expected"].get("reason") == "anchor_unchecked"), (v["id"], c.get("name"))
                if c["expected"].get("ok"):
                    env = c["input"]["envelope"]
                    text = env["record"]
                    assert canonical_text(text), v["id"]
                    assert rid(text) == c["expected"]["id"], v["id"]
                    assert fields(text)[0] == f"oc-attest-key:{c['expected']['type']}:v1", v["id"]
                    # Every binding and takeover carries the address's two signatures; a retire, the issuer's only.
                    own = c["expected"]["type"] != "retire"
                    assert set(env) - {"ots"} == {"record", "issuer_sig"} | ({"address_sig", "nostr_sig"} if own else set()), v["id"]
                    assert c["expected"]["signed"] == {"issuer": True, "address": own}, v["id"]
                    checked += 1
                if c["expected"].get("ok") or c["expected"].get("reason") in SEEN_FAILURES:
                    # The order of the checks this checker can see: placement before the anchor, the anchor before the chain.
                    want = None if c["expected"].get("ok") else c["expected"]["reason"]
                    env = c["input"]["envelope"]
                    assert shaped(env) and copy_check(env, covering(c["input"])) == want, (v["id"], c.get("name"))
                    checked += 1
        elif cat == "wallet_record":
            for c in v.get("cases", [v]):
                assert ("anchor" not in c["input"]) == (c["expected"].get("reason") == "anchor_unchecked"), (v["id"], c.get("name"))
                if c["expected"].get("ok"):
                    text = c["input"]["envelope"]["record"]
                    head, f = fields(text)
                    assert canonical_text(text) and rid(text) == c["expected"]["id"], v["id"]
                    assert head == f"oc-attest-key:{c['expected']['type']}:v1" and f["wallet"] != f["address"], v["id"]
                    # Which signatures travel; whether they verify is BIP-322's, which this checker takes as given.
                    assert {k: f"{k}_sig" in c["input"]["envelope"] for k in ("address", "wallet")} == c["expected"]["signed"], v["id"]
                    checked += 1
        elif cat == "wallet_link":
            # Every record here carries good signatures and a good since block; wallet_link_copies needs a BIP-322 verifier.
            for c in v.get("cases", [v]):
                i = c["input"]
                link = wallet_link(i["wallet"], i["wallet_records"], i.get("at"))
                ident = holder(i["address"], i["address_records"])
                verdict = judge_link(i["address"], ident, i["address_records"], link, holder(i["wallet"], i["wallet_records"]))
                summary = {k: x for k, x in link.items() if k != "_f"}
                assert {"link": summary, "verdict": verdict} == c["expected"], (v["id"], c.get("name"))
                checked += 1
        elif cat == "issuers":
            for c in v.get("cases", [v]):
                if (v["id"], c.get("name")) in SIG_CASES:
                    continue
                got = resolve_issuers(c["input"]["named"], c["input"]["lookup"], d["chain"]["headers"])
                assert got == c["expected"], (v["id"], c.get("name"), got)
                checked += 1
        elif cat == "key_holder":
            for c in v.get("cases", [v]):
                exp, i, case = c["expected"], c["input"], (v["id"], c.get("name"))
                lookup, records = i["lookup"], i["lookup"]["records"]
                if "issuers" in i and i["issuers"] != []:
                    raise AssertionError((*case, "a vector's own issuer terms are only ever empty"))
                # The term vectors are checked case by case: a term rule that skips one fails here, not by a lower count.
                if case in SIG_CASES:
                    assert v["id"] not in ("kh14", "kh22") and case not in TERM_CASES, case
                    continue
                if "issuers" in i:
                    # No terms: only the address's own signature counts, and this checker cannot verify one the vector calls bad.
                    own = [r for r in records if "address_sig" in r["envelope"] and fields(r["envelope"]["record"])[1].get("address") == i["address"]]
                    if exp == {"status": "unbound"} and own:
                        continue
                    assert holder(i["address"], lookup, i.get("namedBinding"), no_terms=True) == exp, case
                else:
                    got = public(holder(i["address"], lookup, i.get("namedBinding"), suspects=i.get("suspects")))
                    assert got == exp, (*case, got)
                checked += 1
        elif cat == "signature":
            for c in v["cases"]:
                i = c.get("input", v.get("input"))
                no_terms = i.get("issuers") == []
                state = holder(i["address"], i["lookup"], i.get("namedBinding"), no_terms=no_terms, suspects=i.get("suspects"))
                assert judge(state, c["evidence"]) == c["expected"], (v["id"], c.get("name"), c["evidence"])
                checked += 1
        elif cat == "authorize":
            for c in v["cases"]:
                text = authorize_text(c["input"])
                assert text is not None and canonical_text(text) and text == c["expected"]["text"], (v["id"], c["name"])
                checked += 1
        elif cat == "authorize_check":
            for c in v["cases"]:
                assert authorize_check(c["input"]) == c["expected"], (v["id"], c["name"])
                checked += 1
        elif cat == "authorize_malformed":
            for c in v["cases"]:
                assert authorize_text(c["input"]) is None and c["expected"] == {"ok": False, "reason": "malformed"}, (v["id"], c["name"])
                checked += 1
        elif cat == "publication":
            for c in v["cases"]:
                head, f = fields(c["input"])
                if head == "oc-attest-key:issuer:v1":
                    want = [["d", f"oc-attest-key:issuer:{rid(c['input'])}"], ["t", "oc-attest-key-issuer"]]
                elif head.startswith("oc-attest-key:wallet-"):
                    want = [["d", f"oc-attest-key:{f['wallet']}:{rid(c['input'])}"], ["t", f"oc-attest-key:{f['wallet']}"], ["t", f"oc-attest-key:{f['address']}"], ["t", "oc-attest-key"]]
                else:
                    want = [["d", f"oc-attest-key:{f['address']}:{rid(c['input'])}"], ["t", f"oc-attest-key:{f['address']}"], ["t", "oc-attest-key"]]
                assert c["expected"] == want, (v["id"], c["name"])
                checked += 1
        elif cat == "publication_no_bare_address":
            # Against kn01's tags for the same record: none is a bare address the record names.
            tags = {rid(c["input"]): c["expected"] for c in next(x for x in d["vectors"] if x["id"] == "kn01")["cases"]}
            for c in v["cases"]:
                _, f = fields(c["input"])
                names = {f[k] for k in ("address", "wallet", "old", "new") if k in f}
                bare = [t for t in tags[rid(c["input"])] if t[0] == "t" and t[1] in names]
                assert bare == [] and c["expected"] == {"bare_address_tags": []}, v["id"]
                checked += 1
        elif cat == "custody_seal":
            i, e = v["input"], v["expected"]
            b, sealed = i["bound"], i["sealed"]
            aad_bytes = custody_seal_aad(b["did_oc"], b["address"], sealed["kid"])
            assert aad_bytes.hex() == e["aad"], v["id"]
            pk = x25519_public(bytes.fromhex(i["seal_private_key"]))
            want = bytes.fromhex(e["identity_secret"])
            assert hpke_seal(pk, b"oc-custody:v1", aad_bytes, want, bytes.fromhex(i["ephemeral_ikm"])) == (b64u(sealed["enc"]), b64u(sealed["ct"])), v["id"]
            assert hpke_open(bytes.fromhex(i["seal_private_key"]), b64u(sealed["enc"]), b"oc-custody:v1", aad_bytes, b64u(sealed["ct"])) == want, v["id"]
            checked += 1
        elif cat == "custody_seal_refused":
            for c in v["cases"]:
                i, sealed, b = c["input"], c["input"]["sealed"], c["input"]["bound"]
                plain = None
                if sealed.get("v") == 1 and sorted(sealed) == ["ct", "enc", "kid", "v"]:
                    aad_bytes = custody_seal_aad(b["did_oc"], b["address"], sealed["kid"])
                    plain = hpke_open(bytes.fromhex(i["seal_private_key"]), b64u(sealed["enc"]), b"oc-custody:v1", aad_bytes, b64u(sealed["ct"]))
                elif c["expected"]["reason"] != "malformed":
                    raise AssertionError((v["id"], c["name"]))
                if c["expected"]["reason"] == "bundle_address_mismatch":  # it opens; the address check is the curve's
                    assert plain is not None and len(plain) == 32, (v["id"], c["name"])
                else:
                    assert plain is None, (v["id"], c["name"])
                checked += 1
        elif cat == "custody_reseal":
            i, e = v["input"], v["expected"]
            b, sealed, to = i["bound"], i["sealed"], i["to"]
            nxt = d["burn_keys"]["next_custody_seal"]
            assert to == {"kid": nxt["kid"], "public_key": nxt["public_key"]}, v["id"]
            plain = hpke_open(bytes.fromhex(i["seal_private_key"]), b64u(sealed["enc"]), b"oc-custody:v1", custody_seal_aad(b["did_oc"], b["address"], sealed["kid"]), b64u(sealed["ct"]))
            assert plain is not None and plain.hex() == e["identity_secret"], v["id"]
            aad_bytes = custody_seal_aad(b["did_oc"], b["address"], to["kid"])
            assert aad_bytes.hex() == e["aad"], v["id"]
            again = hpke_seal(b64u(to["public_key"]), b"oc-custody:v1", aad_bytes, plain, bytes.fromhex(i["ephemeral_ikm"]))
            assert again == (b64u(e["resealed"]["enc"]), b64u(e["resealed"]["ct"])) and e["resealed"]["kid"] == to["kid"], v["id"]
            assert hpke_open(bytes.fromhex(e["opens_with"]), again[0], b"oc-custody:v1", aad_bytes, again[1]) == plain, v["id"]
            assert hpke_open(bytes.fromhex(i["seal_private_key"]), again[0], b"oc-custody:v1", aad_bytes, again[1]) is None, v["id"]
            assert e["old_key_opens"] is False, v["id"]
            checked += 1
        elif cat == "handover":
            i, e = v["input"], v["expected"]
            aad_bytes = handover_aad(i["fields"])
            assert aad_bytes.decode() == e["aad"], v["id"]
            sk = bytes.fromhex(i["frame_private_key"])
            assert x25519_public(sk) == b64u(i["fields"]["frame_key"]), v["id"]
            want = bytes.fromhex(i["identity_secret"])
            sealed = hpke_seal(b64u(i["fields"]["frame_key"]), b"oc-keys:handover:v1", aad_bytes, want, bytes.fromhex(i["ephemeral_ikm"]))
            assert sealed == (b64u(e["handover"]["enc"]), b64u(e["handover"]["ciphertext"])), v["id"]
            assert hpke_open(sk, sealed[0], b"oc-keys:handover:v1", aad_bytes, sealed[1]).hex() == e["identity_secret"], v["id"]
            checked += 1
        elif cat == "handover_refused":
            for c in v["cases"]:
                i, h = c["input"], c["input"]["handover"]
                if sorted(h) != ["ciphertext", "enc"]:
                    assert c["expected"]["reason"] == "malformed", (v["id"], c["name"])
                    checked += 1
                    continue
                plain = hpke_open(bytes.fromhex(i["frame_private_key"]), b64u(h["enc"]), b"oc-keys:handover:v1", handover_aad(i["fields"]), b64u(h["ciphertext"]))
                if c["expected"]["reason"] == "bundle_address_mismatch":
                    assert plain is not None and len(plain) == 32, (v["id"], c["name"])
                else:
                    assert c["expected"]["reason"] == "open_failed" and plain is None, (v["id"], c["name"])
                checked += 1
        elif cat == "takeover_request":
            # kr03's envelope, less the issuer's signature.
            kr03 = dict(by_id["kr03"]["input"]["envelope"])
            kr03.pop("issuer_sig")
            assert kr03 == v["expected"], v["id"]
            checked += 1
        elif cat == "opener_job":
            i, e = v["input"], v["expected"]
            text = job_text(i["kid"], i["job"])
            assert text == e["text"], v["id"]
            assert hashlib.sha256(i["job"]["binding"].encode()).hexdigest() == e["binding_sha256"], v["id"]
            # Ed25519 is deterministic: the handover key's own signature is the committed one.
            assert signers["handover_signer"].sign(text.encode()) == b64u(e["sig"]), v["id"]
            assert ed25519_verifies(handover_pub, e["sig"], text) and not ed25519_verifies(opener_pub, e["sig"], text), v["id"]
            checked += 1
        elif cat == "opener_job_refused":
            for c in v["cases"]:
                i = c["input"]
                assert ed25519_verifies(handover_pub, i["sig"], job_text(i["kid"], i["job"])) == c["expected"]["verifies"], (v["id"], c["name"])
                checked += 1
        elif cat == "opener_reseal_job":
            i, e = v["input"], v["expected"]
            text = reseal_job_text(i["kid"], i["job"])
            assert text == e["text"], v["id"]
            assert hashlib.sha256(i["job"]["binding"].encode()).hexdigest() == e["binding_sha256"], v["id"]
            assert signers["handover_signer"].sign(text.encode()) == b64u(e["sig"]), v["id"]
            assert ed25519_verifies(handover_pub, e["sig"], text) and not ed25519_verifies(opener_pub, e["sig"], text), v["id"]
            checked += 1
        elif cat == "opener_reseal_job_refused":
            for c in v["cases"]:
                i = c["input"]
                assert ed25519_verifies(handover_pub, i["sig"], reseal_job_text(i["kid"], i["job"])) == c["expected"]["verifies"], (v["id"], c["name"])
                checked += 1
        elif cat == "opener_request":
            for c in v["cases"]:
                i, e = c["input"], c["expected"]
                text = request_text(i)
                assert text == e["text"], (v["id"], c["name"])
                assert hashlib.sha256(i["body"].encode()).hexdigest() == e["body_sha256"], (v["id"], c["name"])
                assert signers["opener"].sign(text.encode()) == b64u(e["sig"]), (v["id"], c["name"])
                assert ed25519_verifies(opener_pub, e["sig"], text) and not ed25519_verifies(handover_pub, e["sig"], text), (v["id"], c["name"])
                checked += 1
        elif cat == "opener_request_refused":
            for c in v["cases"]:
                i = c["input"]
                assert ed25519_verifies(opener_pub, i["sig"], request_text(i)) == c["expected"]["verifies"], (v["id"], c["name"])
                checked += 1
    # The v2 lock and rotation categories are each read, so none silently stops being checked.
    assert seen == {"lock_bundle": 1, "lock_v2": 2, "open_v2": 10, "rotate": 4, "rotate_commit": 20}, seen
    print(f"keys-v1: {checked} checks passed in Python")


if __name__ == "__main__":
    main(sys.argv[1])
