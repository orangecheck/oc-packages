"""A second implementation of the parts of keys-v1.json that need no curve
math: the PRF salt, both recovery phrases, both key-encryption keys, every
lock's additional data and ciphertext, every open, the record texts and ids,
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
    lines = ["oc-keys:lock:v1", f"method: {copy['method']}", f"did_oc: {copy['did_oc']}"]
    if copy["method"] == "passkey":
        lines.append(f"credential_id: {copy['credential_id']}")
    lines.append(f"address: {copy['address']}")
    return ("\n".join(lines) + "\n").encode()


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
        b = b"" if slot not in env else sig_bytes(slot, env[slot])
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


UNREAD = {"status": "refused", "reason": "unavailable"}


def refused(reason):
    return {"status": "refused", "reason": reason}


# The issuer terms every record and key-holder vector is read under (the file's `issuer`, ki01), set by main.
TERMS = []
TERM_CASES = {
    ("kh18", "naming a block before its issuer's term: noise"),
    ("kh18", "a user binding under an issuer the verifier does not hold: ignored"),
}


ISSUER_KEYS = {"record", "old_sig", "new_sig", "ots"}
# Hand-overs whose signature the vector calls bad; this checker takes signatures as given, so it skips them.
SIG_CASES = {("ki03", None)}


def resolve_issuers(named, lookup, headers):
    """The issuer terms (README section 4): forward from the first issuer, a term ending at its earliest anchored hand-over."""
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
        garbage = a is not None and not isinstance(a, int)
        # Off the chain a since block can name any height, so only an on-chain one bounds the anchor.
        bad_anchor = garbage or (on_chain and a is not None and a <= int(f["since_height"]))
        prev = valid.get(rid(e["record"]), {"anchor": None, "bad": None})
        bad = "bad_anchor" if bad_anchor or prev["bad"] == "bad_anchor" else None if on_chain else "issuer_record_unverified"
        valid[rid(e["record"])] = {"f": f, "anchor": earliest(prev["anchor"], None if garbage else a), "bad": bad}
    terms, seen = [{"address": named, "from": 0}], {named}
    while True:
        last = terms[-1]
        out = [x for x in valid.values() if x["f"]["old"] == last["address"] and int(x["f"]["since_height"]) >= last["from"]]
        if not out:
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
        last["until"] = {"since": int(x["f"]["since_height"]), "anchoredAt": min(anchors)}
        terms.append({"address": x["f"]["new"], "from": int(x["f"]["since_height"])})
    return {"ok": True, "terms": terms}


def context_terms(issuer, headers):
    """The terms the first issuer and the file's complete read resolve to."""
    r = resolve_issuers(issuer["named"], issuer["lookup"], headers)
    assert r["ok"], r
    return r["terms"]


def in_term(f, anchor):
    """Whether a record's issuer signed it inside that issuer's term: its since block in the term, its anchor by the end."""
    term = next((t for t in TERMS if t["address"] == f.get("issuer")), None)
    if term is None or int(f["since_height"]) < term["from"]:
        return False
    if "until" in term:
        return anchor is not None and anchor <= term["until"]["anchoredAt"]
    return True


def unchecked(lookup):
    """Whether a copy came with neither a proof nor null: its anchor was not checked (README section 4)."""
    proof = lambda a: isinstance(a, dict) and isinstance(a.get("digest"), str) and type(a.get("height")) in (int, float)
    return any("anchor" not in r or not (r["anchor"] is None or proof(r["anchor"])) for r in lookup["records"])


def holder(address, lookup, named_binding=None, no_terms=False):
    """The key-holder state from records whose signatures are taken as given (README section 4)."""
    if unchecked(lookup):
        return refused("anchor_unchecked")
    if not lookup["complete"]:
        # Short of the floor only the user's key resolves, from the records in hand.
        s = holder(address, dict(lookup, complete=True), named_binding, no_terms)
        return dict(s, read="partial") if s["status"] == "bound" and s["holder"] == "user" else UNREAD
    recs = {}
    for r in lookup["records"]:
        env = r["envelope"]
        head, f = fields(env["record"])
        if f.get("address") != address:
            continue
        # A record outside its issuer's term is noise, whoever signed it.
        if not no_terms and not in_term(f, covering(r)):
            continue
        # A binding or takeover counts only with the address's own two signatures beside the issuer's.
        if head != RETIRE and not {"address_sig", "nostr_sig"} <= set(env):
            continue
        i = rid(env["record"])
        prev = recs.get(i)
        recs[i] = (head, f, earliest(prev[2] if prev else None, covering(r)))
    if no_terms:
        # Without terms only a binding or takeover the address's own key signed could count.
        own = [r for r in lookup["records"] if "address_sig" in r["envelope"] and fields(r["envelope"]["record"])[0] != RETIRE]
        return UNREAD if named_binding or any(fields(r["envelope"]["record"])[1].get("address") == address for r in own) else {"status": "unbound"}
    bindings = [(i, f, a) for i, (h, f, a) in recs.items() if h == "oc-attest-key:binding:v1"]
    takeovers = [(i, f, a) for i, (h, f, a) in recs.items() if h == "oc-attest-key:takeover:v1"]
    retires = [(i, f, a) for i, (h, f, a) in recs.items() if h == RETIRE]
    if not bindings:
        if takeovers:
            return refused("takeover_without_binding")
        return refused("named_binding_missing") if named_binding else {"status": "unbound"}
    if len(bindings) > 1:
        return refused("conflicting_bindings")
    bid, b, b_anchor = bindings[0]
    if named_binding and named_binding != bid:
        return refused("named_binding_missing")
    state = {"status": "bound", "born": b["key_holder"], "holder": b["key_holder"], "binding": bid}
    if b_anchor is not None:
        state["_binding_anchored_at"] = b_anchor
    if len(takeovers) > 1:
        return refused("conflicting_takeovers")
    t = takeovers[0] if takeovers else None
    if t and t[1]["binding"] != bid:
        return refused("takeover_without_binding")
    # A retire counts only against the custodial binding it names; after a takeover, only if anchored before it could be made.
    rs = [x for x in retires if x[1]["binding"] == bid and b["key_holder"] == "orangecheck"]
    if t:
        if any(a is not None and a <= int(t[1]["since_height"]) for _, _, a in rs):
            return refused("takeover_after_retire")
        rs = []
    if len(rs) > 1:
        return refused("conflicting_retires")
    r = rs[0] if rs else None
    if t:
        state.update(holder="user", takeover=t[0], takeover_since=int(t[1]["since_height"]))
        if t[2] is not None:
            state["takeover_anchored_at"] = t[2]
    elif r:
        state.update(holder="retired", retire=r[0], retire_reason=r[1]["reason"])
    return state


def public(state):
    """A state as the vectors write it: without this checker's own working fields."""
    return {k: v for k, v in state.items() if not k.startswith("_")}


def looks_good(env, headers):
    """A retire as far as this checker can see one: canonical, the issuer's signature only, its since block on the chain."""
    head, f = fields(env["record"])
    return (
        head == RETIRE
        and canonical_text(env["record"])
        and set(env) - {"ots"} == {"record", "issuer_sig"}
        and headers.get(f["since_height"]) == f["since_block"]
    )


def noise_by_shape(env):
    """A binding or takeover without the address's own signatures: noise whoever signed it."""
    head, _ = fields(env["record"])
    return head != RETIRE and not {"address_sig", "nostr_sig"} <= set(env)


def judge(state, ev):
    """The signature rule (README section 5), from the state alone."""
    if state["status"] == "refused":
        return {"accept": False, "reason": "unread" if state["reason"] == "unavailable" else "unresolved"}
    if state["status"] == "unbound":
        return {"accept": True, "reason": "unbound"}
    a, m, live = ev.get("anchoredAt"), ev.get("madeAfter"), ev.get("live")
    if any(h is not None and (not isinstance(h, int) or h < 0) for h in (a, m)) or (a is not None and m is not None and m >= a):
        return {"accept": False, "reason": "bad_evidence"}
    j = judge_bound(state, a, m, live)
    if state.get("read") != "partial":
        return j
    # From a partial read only an acceptance stands.
    return dict(j, read="partial") if j["accept"] else {"accept": False, "reason": "unread"}


def judge_bound(state, a, m, live):
    # No key ochk.io holds signed before its binding was anchored.
    if state["born"] == "orangecheck" and a is not None and a < state.get("_binding_anchored_at", -1):
        return {"accept": True, "reason": "before_binding"}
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


def authorize_text(i):
    """The lock authorization (README section 3), or None where a field cannot be carried."""
    hexd = "0123456789abcdef"
    did, op, nonce, cred = i.get("did_oc"), i.get("operation"), i.get("nonce"), i.get("credential_id")
    if not (isinstance(did, str) and did.startswith("did:oc:") and len(did) == 39 and all(c in hexd for c in did[7:])):
        return None
    if not mainnet_p2wpkh(i.get("address")) or not (isinstance(nonce, str) and len(nonce) == 64 and all(c in hexd for c in nonce)):
        return None
    if op == "phrase_copy":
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
    if state["status"] == "refused":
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
    TERMS[:] = context_terms(d["issuer"], d["chain"]["headers"])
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
            headers = d["chain"]["headers"]
            for c in v.get("cases", [v]):
                before = checked
                exp, i = c["expected"], c["input"]
                lookup, records = i["lookup"], i["lookup"]["records"]
                if "issuers" in i and i["issuers"] != []:
                    raise AssertionError((v["id"], c.get("name"), "a vector's own issuer terms are only ever empty"))
                if "issuers" in i:
                    # No terms: only the address's own signature counts, and this checker cannot verify one the vector calls bad.
                    own = [r for r in records if "address_sig" in r["envelope"] and fields(r["envelope"]["record"])[1].get("address") == i["address"]]
                    if exp == {"status": "unbound"} and own:
                        continue
                    assert holder(i["address"], lookup, i.get("namedBinding"), no_terms=True) == exp, (v["id"], c.get("name"))
                    checked += 1
                elif unchecked(lookup):
                    assert exp == refused("anchor_unchecked") == holder(i["address"], lookup), (v["id"], c.get("name"))
                    checked += 1
                elif exp["status"] == "bound":
                    # The records the vectors call good, and every retire that looks good here: a retire it ignores must change nothing.
                    ids = {exp["binding"], exp.get("takeover"), exp.get("retire")}
                    good = dict(lookup, records=[r for r in records if rid(r["envelope"]["record"]) in ids or looks_good(r["envelope"], headers)])
                    assert public(holder(i["address"], good)) == exp, (v["id"], c.get("name"))
                    checked += 1
                elif not lookup["complete"]:
                    # Short of the floor anything but the user's key is unavailable, a conflict among the records in hand included.
                    assert exp == UNREAD and holder(i["address"], lookup) == UNREAD, (v["id"], c.get("name"))
                    checked += 1
                elif exp["status"] == "unbound" and all(
                    noise_by_shape(r["envelope"])
                    or looks_good(r["envelope"], headers)
                    or not in_term(fields(r["envelope"]["record"])[1], covering(r))
                    for r in records
                ):
                    assert holder(i["address"], lookup) == exp, (v["id"], c.get("name"))
                    checked += 1
                # The term vectors are checked case by case: a term rule that skips one fails here, not by a lower count.
                if v["id"] in ("kh14", "kh22") or (v["id"], c.get("name")) in TERM_CASES:
                    assert checked > before, (v["id"], c.get("name"), "not checked")
        elif cat == "signature":
            for c in v["cases"]:
                i = c.get("input", v.get("input"))
                state = holder(i["address"], i["lookup"], i.get("namedBinding"), no_terms=i.get("issuers") == [])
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
    print(f"keys-v1: {checked} checks passed in Python")


if __name__ == "__main__":
    main(sys.argv[1])
